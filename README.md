# vercel-hivemindos

Vercel AI SDK tools for the [HivemindOS SuperAgent API](https://www.hivemindos.app/superagent-api/docs/)
— research, memory, web data, and models behind one API key — with a
**hard spend cap enforced in code**, not just documented.

Built for the SuperAgent API integration bounty ("Vercel AI SDK tool"):
https://www.hivemindos.app/superagent-api/rewards/

## Safety first (the whole point)

- **Spend cap, default zero.** Paid calls are refused *before any network
  traffic* unless the operator sets `HIVEMINDOS_MAX_SPEND_CREDITS` to a
  whole number of Agent Credits. Every paid call must declare its
  estimated cost (check pricing first); cumulative estimates can never
  exceed the cap in a process. The estimate is also sent as `maxCredits`,
  the server-enforced per-call ceiling, so a call whose up-front price
  doesn't fit is refused server-side too. There is no silent spending —
  a model driving these tools cannot spend past the cap you set.
- **No money-moving operations, ever.** Wallet, trading, swap, transfer,
  signing, x402, payment, and credit top-up services/operations are
  refused in code, before sending. This package is for read/research/
  memory style capabilities only; it never touches wallets, keys, or
  signing.
- **Key from the environment only.** `HIVEMINDOS_API_KEY` is read from
  the environment, never hardcoded, never logged, never put in errors.
  There is deliberately no `apiKey` option. Use a restricted key (e.g.
  `services:read` + `services:invoke` scoped to the services you need)
  and keep it server-side — never ship it to a browser.
- **App attribution on every call.** Every request sends
  `x-hivemindos-app: app_7d7e5aafd321`, so usage through this tool is
  attributed to the app (the app earns 5% of what others spend through
  it, per the rewards page; your own use doesn't count).
- **Idempotency.** Mutations send a unique `Idempotency-Key`, so a retry
  returns the first result instead of repeating paid work.

## Install

```bash
npm install vercel-hivemindos ai zod   # once published
# from source:
npm install && npm run build
```

Peer dependencies: `ai` ^5 || ^6 || ^7 and `zod` ^3.25 || ^4
(verified against ai 7.1.5 + zod 4.6.7, and ai 5.0.299 + zod 3.25.76). The underlying
client (`vercel-hivemindos/client`) has zero dependencies and uses the
global `fetch` (Node >= 18).

## Usage

```bash
export HIVEMINDOS_API_KEY="hmos_live_..."      # your key, server-side only
export HIVEMINDOS_MAX_SPEND_CREDITS="100"      # hard cap; omit/0 = no paid calls
```

```ts
import { generateText } from "ai";
import { hivemindosTools } from "vercel-hivemindos";

const { text } = await generateText({
  model, // your AI SDK model
  tools: hivemindosTools(),
  prompt:
    "Check HivemindOS pricing, then research the strongest evidence " +
    "for this thesis and summarize it.",
});
```

Tools provided (all sharing one spend-capped client/ledger):

| Tool | Cost | What it does |
| --- | --- | --- |
| `hivemindos_capabilities` | free | `GET /capabilities/{serviceId}` — operations a service offers |
| `hivemindos_pricing` | free | `GET /pricing` — quoted costs |
| `hivemindos_credits_balance` | free | `GET /credits/balance` |
| `hivemindos_invoke` | paid, capped | `POST /services/{serviceId}/invoke` with `{ operationId, input, maxCredits }` |

The tools use the current AI SDK shape,
`tool({ description, inputSchema: z.object(...), execute })`
(`inputSchema` replaced the older `parameters` field in AI SDK 5).

Direct client use (no AI SDK needed):

```ts
import { HivemindOSClient } from "vercel-hivemindos/client";

const client = new HivemindOSClient(); // key + cap from environment
console.log(await client.pricing());                        // read-only
console.log(await client.listCapabilities("hive-research")); // read-only
const result = await client.invoke(
  "hive-research",
  "analyses.create",
  { question: "Summarize the strongest evidence for this thesis." },
  { estimatedCostCredits: 12 }, // quoted cost; refused if over cap
);
```

API base: `https://api.hivemindos.app/v1`. The OpenAPI contract at
`https://api.hivemindos.app/v1/openapi.json` is authoritative for
request/response schemas — verify against it before relying on a new
operation.

## Tests

Offline, no network, no real key. The client is structured with no
`ai`/`zod` imports, so tests need only TypeScript + Node's built-in
test runner, with an injected fake transport:

```bash
npm install
npm test          # tsc (client + tests) && node --test
npm run typecheck # full typecheck incl. tools.ts against ai/zod
npm run build     # emit dist/ with declarations
```

Tests cover: default-zero cap blocking paid calls pre-network, zero-cost
calls at cap 0, cumulative cap enforcement, invalid/missing estimates,
bad env cap, app header + bearer + idempotency header on every call,
invoke URL/body shape (`{operationId, input, maxCredits}`), env-only key
handling, server errors not leaking the key, and wallet/trading/swap/
top-up/signing/payment refusal.

## License

MIT. See [LICENSE](LICENSE).
