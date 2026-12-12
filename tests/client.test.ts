/**
 * Offline unit tests: no network, no real key, no ai/zod imports.
 * Run: npm test   (compiles src/client.ts + tests with tsc, then node --test)
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  APP_HEADER_VALUE,
  BlockedOperation,
  HivemindOSClient,
  MissingApiKey,
  SpendCapExceeded,
  spendCapFromEnv,
  type Transport,
} from "../src/client.js";

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fakeTransport(calls: Call[]): Transport {
  return async (method, url, headers, body) => {
    calls.push({ method, url, headers, body });
    return { status: 200, payload: { ok: true, result: "stub" } };
  };
}

function makeClient(calls: Call[], cap = 100): HivemindOSClient {
  return new HivemindOSClient({
    maxSpendCredits: cap,
    transport: fakeTransport(calls),
    env: { HIVEMINDOS_API_KEY: "test-key-not-real" },
  });
}

describe("spend cap", () => {
  test("default cap is zero: paid calls blocked pre-network", async () => {
    assert.equal(spendCapFromEnv({}), 0);
    const calls: Call[] = [];
    const client = makeClient(calls, 0);
    await assert.rejects(
      () =>
        client.invoke("hive-research", "analyses.create", {}, {
          estimatedCostCredits: 1,
        }),
      SpendCapExceeded,
    );
    assert.deepEqual(calls, []); // refused before any network call
  });

  test("zero-cost invoke is allowed at cap 0, with maxCredits 0", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 0);
    const out = await client.invoke("hive-research", "analyses.create", {}, {
      estimatedCostCredits: 0,
    });
    assert.equal(out.ok, true);
    assert.equal(JSON.parse(calls[0].body!).maxCredits, 0);
  });

  test("call within cap goes through and reserves", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 100);
    const out = await client.invoke(
      "hive-research",
      "analyses.create",
      { question: "hi" },
      { estimatedCostCredits: 40 },
    );
    assert.equal(out.ok, true);
    assert.equal(client.ledger.spentCredits, 40);
    assert.equal(client.ledger.remainingCredits, 60);
  });

  test("cumulative calls cannot exceed cap", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 100);
    await client.invoke("hive-research", "analyses.create", {}, {
      estimatedCostCredits: 70,
    });
    await assert.rejects(
      () =>
        client.invoke("hive-research", "analyses.create", {}, {
          estimatedCostCredits: 31,
        }),
      SpendCapExceeded,
    );
    assert.equal(calls.length, 1); // second call never sent
  });

  test("negative, fractional, or missing estimate rejected pre-network", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 100);
    for (const bad of [-5, 1.5, Number.NaN, undefined]) {
      await assert.rejects(
        () =>
          client.invoke("hive-research", "analyses.create", {}, {
            estimatedCostCredits: bad as number,
          }),
        /estimatedCostCredits is required/,
      );
    }
    assert.deepEqual(calls, []);
  });

  test("bad env cap rejected", () => {
    assert.throws(
      () => spendCapFromEnv({ HIVEMINDOS_MAX_SPEND_CREDITS: "lots" }),
      /whole number/,
    );
    assert.throws(
      () => spendCapFromEnv({ HIVEMINDOS_MAX_SPEND_CREDITS: "-1" }),
      /whole number/,
    );
    assert.throws(
      () => spendCapFromEnv({ HIVEMINDOS_MAX_SPEND_CREDITS: "1.5" }),
      /whole number/,
    );
    assert.equal(spendCapFromEnv({ HIVEMINDOS_MAX_SPEND_CREDITS: " 25 " }), 25);
  });
});

describe("headers, key, and request shape", () => {
  test("app header and bearer on every call; idempotency on mutation", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls);
    await client.listCapabilities("hive-research");
    await client.pricing();
    await client.creditsBalance();
    await client.invoke("hive-research", "analyses.create", {}, {
      estimatedCostCredits: 1,
    });
    assert.equal(calls.length, 4);
    for (const call of calls) {
      assert.equal(call.headers["x-hivemindos-app"], APP_HEADER_VALUE);
      assert.equal(call.headers.Authorization, "Bearer test-key-not-real");
    }
    assert.ok(calls[3].headers["Idempotency-Key"]?.startsWith("vercel-hivemindos-"));
    assert.equal(calls[0].headers["Idempotency-Key"], undefined);
  });

  test("read endpoints hit the documented paths", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls);
    await client.listCapabilities("hive-research");
    await client.pricing();
    await client.creditsBalance();
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        "GET https://api.hivemindos.app/v1/capabilities/hive-research",
        "GET https://api.hivemindos.app/v1/pricing",
        "GET https://api.hivemindos.app/v1/credits/balance",
      ],
    );
  });

  test("invoke URL and body shape", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls);
    await client.invoke("hive-research", "analyses.create", { q: 1 }, {
      estimatedCostCredits: 1,
    });
    assert.equal(calls[0].method, "POST");
    assert.equal(
      calls[0].url,
      "https://api.hivemindos.app/v1/services/hive-research/invoke",
    );
    assert.deepEqual(JSON.parse(calls[0].body!), {
      operationId: "analyses.create",
      input: { q: 1 },
      maxCredits: 1,
    });
  });

  test("missing key raises; key and cap come from env only", () => {
    assert.throws(() => new HivemindOSClient({ env: {} }), MissingApiKey);
    const client = new HivemindOSClient({
      env: {
        HIVEMINDOS_API_KEY: "env-key",
        HIVEMINDOS_MAX_SPEND_CREDITS: "5",
      },
    });
    assert.equal(client.buildHeaders().Authorization, "Bearer env-key");
    assert.equal(client.ledger.capCredits, 5);
  });

  test("server error surfaces status/text, never the key", async () => {
    const client = new HivemindOSClient({
      env: { HIVEMINDOS_API_KEY: "test-key-not-real" },
      transport: async () => ({
        status: 409,
        payload: { ok: false, error: "price exceeds maxCredits" },
      }),
    });
    await assert.rejects(
      () => client.pricing(),
      (err: Error) => {
        assert.match(err.message, /HTTP 409/);
        assert.match(err.message, /price exceeds maxCredits/);
        assert.ok(!err.message.includes("test-key-not-real"));
        return true;
      },
    );
  });
});

describe("blocked operations", () => {
  test("wallet/trading/swap/top-up/signing refused pre-network", async () => {
    const cases: Array<[string, string]> = [
      ["managed-wallets", "wallets.create"],
      ["trading", "trades.execute"],
      ["swaps", "swap.execute"],
      ["credits", "credits.x402.top-up"],
      ["hive-research", "wallet.transfer"],
      ["hive-research", "tx.sign"],
      ["payments", "payment.create"],
    ];
    for (const [service, op] of cases) {
      const calls: Call[] = [];
      const client = makeClient(calls, 10_000);
      await assert.rejects(
        () => client.invoke(service, op, {}, { estimatedCostCredits: 1 }),
        BlockedOperation,
        `${service}/${op}`,
      );
      assert.deepEqual(calls, []);
    }
  });

  test("blocked service also refused for capabilities lookup", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 10_000);
    await assert.rejects(() => client.listCapabilities("managed-wallets"), BlockedOperation);
    assert.deepEqual(calls, []);
  });

  test("blocked check wins over spend cap (no reservation made)", async () => {
    const calls: Call[] = [];
    const client = makeClient(calls, 100);
    await assert.rejects(
      () => client.invoke("trading", "trades.execute", {}, { estimatedCostCredits: 10 }),
      BlockedOperation,
    );
    assert.equal(client.ledger.spentCredits, 0);
  });
});
