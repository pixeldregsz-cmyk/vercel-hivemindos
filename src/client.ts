/**
 * Minimal, spend-capped client for the HivemindOS SuperAgent API.
 *
 * Safety defaults (enforced in code, not just documented):
 * - API key comes from the HIVEMINDOS_API_KEY environment variable only.
 *   It is never hardcoded, logged, or included in error messages.
 * - Every request carries the app attribution header
 *   `x-hivemindos-app: app_7d7e5aafd321`.
 * - Paid (invoke) calls require an explicit estimated cost and are refused
 *   *before any network traffic* if they would exceed the spend cap.
 *   The cap comes from HIVEMINDOS_MAX_SPEND_CREDITS and defaults to 0,
 *   i.e. paid calls are blocked until the operator opts in with a number.
 * - Wallet / trading / swap / top-up style services are refused outright.
 *   This package is for read/research/memory style capabilities only.
 * - Mutations send a unique Idempotency-Key, per the SuperAgent API docs.
 *
 * This module has zero dependencies (no `ai` / `zod` imports) so it can be
 * unit-tested and reused on its own. See tools.ts for the Vercel AI SDK
 * tool wrappers.
 */

export const APP_HEADER_NAME = "x-hivemindos-app";
export const APP_HEADER_VALUE = "app_7d7e5aafd321";
export const DEFAULT_BASE_URL = "https://api.hivemindos.app/v1";

/** Substrings that mark a service/operation as money-moving. Refused always. */
export const BLOCKED_MARKERS = [
  "wallet",
  "trade",
  "trading",
  "swap",
  "top-up",
  "topup",
  "transfer",
  "sign",
  "x402",
  "credits.x402",
  "payment",
] as const;

/** Raised before any network call when a call would exceed the cap. */
export class SpendCapExceeded extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendCapExceeded";
  }
}

/** Raised for wallet/trading/swap/top-up style operations. */
export class BlockedOperation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedOperation";
  }
}

/** Raised when HIVEMINDOS_API_KEY is not set in the environment. */
export class MissingApiKey extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingApiKey";
  }
}

export type Env = Record<string, string | undefined>;

function defaultEnv(): Env {
  // Guarded so importing this module outside Node does not throw; the
  // constructor still refuses to run without a key.
  return typeof process !== "undefined" && process.env ? process.env : {};
}

/** Read the spend cap (in Agent Credits). Default 0 = paid calls off. */
export function spendCapFromEnv(env: Env = defaultEnv()): number {
  const raw = (env.HIVEMINDOS_MAX_SPEND_CREDITS ?? "0").trim();
  if (!/^\d+$/.test(raw)) {
    // Covers non-numeric and negative values alike.
    throw new Error(
      "HIVEMINDOS_MAX_SPEND_CREDITS must be a whole number of credits >= 0",
    );
  }
  return Number.parseInt(raw, 10);
}

export function checkNotBlocked(serviceId: string, operationId = ""): void {
  const haystack = `${serviceId} ${operationId}`.toLowerCase();
  for (const marker of BLOCKED_MARKERS) {
    if (haystack.includes(marker)) {
      throw new BlockedOperation(
        `Refusing money-moving operation: ${serviceId}/${operationId}. ` +
          "This package never performs wallet, trading, swap, signing, " +
          "or top-up actions.",
      );
    }
  }
}

/** Tracks estimated spend for this process against a hard cap. */
export class SpendLedger {
  readonly capCredits: number;
  spentCredits = 0;

  constructor(capCredits: number) {
    if (!Number.isInteger(capCredits) || capCredits < 0) {
      throw new Error("capCredits must be a whole number >= 0");
    }
    this.capCredits = capCredits;
  }

  get remainingCredits(): number {
    return this.capCredits - this.spentCredits;
  }

  /** Reserve an estimated cost, or throw before any network call. */
  authorize(estimatedCostCredits: number): void {
    if (
      estimatedCostCredits === undefined ||
      estimatedCostCredits === null ||
      !Number.isInteger(estimatedCostCredits) ||
      estimatedCostCredits < 0
    ) {
      throw new Error(
        "estimatedCostCredits is required and must be a whole number >= 0; " +
          "check GET /pricing first and pass the quoted cost.",
      );
    }
    if (estimatedCostCredits === 0) return;
    if (this.spentCredits + estimatedCostCredits > this.capCredits) {
      throw new SpendCapExceeded(
        `Refused before sending: estimated ${estimatedCostCredits} ` +
          `credits would exceed cap ${this.capCredits} ` +
          `(already reserved ${this.spentCredits}). ` +
          "Raise HIVEMINDOS_MAX_SPEND_CREDITS explicitly to allow more.",
      );
    }
    this.spentCredits += estimatedCostCredits;
  }
}

export interface TransportResponse {
  status: number;
  payload: Record<string, unknown>;
}

/**
 * Transport signature: (method, url, headers, body) -> { status, payload }.
 * Injectable for tests; the default uses the global `fetch` (Node >= 18).
 */
export type Transport = (
  method: string,
  url: string,
  headers: Record<string, string>,
  body: string | undefined,
) => Promise<TransportResponse>;

const fetchTransport: Transport = async (method, url, headers, body) => {
  const resp = await fetch(url, { method, headers, body });
  const text = await resp.text();
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return { status: resp.status, payload };
};

export interface HivemindOSClientOptions {
  /** API base URL. Defaults to https://api.hivemindos.app/v1 */
  baseUrl?: string;
  /**
   * Hard spend cap in Agent Credits for this process. Defaults to
   * HIVEMINDOS_MAX_SPEND_CREDITS from the environment, itself defaulting
   * to 0 (paid calls blocked).
   */
  maxSpendCredits?: number;
  /** Injectable transport (tests). Defaults to global fetch. */
  transport?: Transport;
  /**
   * Environment to read HIVEMINDOS_API_KEY / HIVEMINDOS_MAX_SPEND_CREDITS
   * from. Defaults to process.env. Injectable for tests; the key is only
   * ever read from an environment map, never from a file or a literal
   * option on this client.
   */
  env?: Env;
}

export interface InvokeOptions {
  /** Quoted cost in Agent Credits. Required; refused if over the cap. */
  estimatedCostCredits: number;
  /** Optional caller-supplied idempotency key; one is generated otherwise. */
  idempotencyKey?: string;
}

/** Thin SuperAgent API client with a hard, code-enforced spend cap. */
export class HivemindOSClient {
  readonly baseUrl: string;
  readonly ledger: SpendLedger;
  readonly #apiKey: string;
  readonly #transport: Transport;

  constructor(options: HivemindOSClientOptions = {}) {
    const env = options.env ?? defaultEnv();
    const apiKey = env.HIVEMINDOS_API_KEY;
    if (!apiKey) {
      throw new MissingApiKey(
        "Set HIVEMINDOS_API_KEY in the environment. " +
          "Never hardcode it or commit it to a repository.",
      );
    }
    this.#apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    const cap = options.maxSpendCredits ?? spendCapFromEnv(env);
    this.ledger = new SpendLedger(cap);
    this.#transport = options.transport ?? fetchTransport;
  }

  buildHeaders(idempotencyKey?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.#apiKey}`,
      "Content-Type": "application/json",
      [APP_HEADER_NAME]: APP_HEADER_VALUE,
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    return headers;
  }

  async #request(
    method: string,
    path: string,
    body?: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<Record<string, unknown>> {
    const url = `${this.baseUrl}/${path.replace(/^\/+/, "")}`;
    const data = body !== undefined ? JSON.stringify(body) : undefined;
    const { status, payload } = await this.#transport(
      method,
      url,
      this.buildHeaders(idempotencyKey),
      data,
    );
    if (status >= 400 || payload.ok === false) {
      // Never echo the key; surface only the server's error text.
      const detail =
        typeof payload.error === "string" ? payload.error : "unknown error";
      throw new Error(`SuperAgent API error (HTTP ${status}): ${detail}`);
    }
    return payload;
  }

  // --- free / read-only helpers (no spend authorization needed) ---

  async listCapabilities(serviceId: string): Promise<Record<string, unknown>> {
    checkNotBlocked(serviceId);
    return this.#request(
      "GET",
      `/capabilities/${encodeURIComponent(serviceId)}`,
    );
  }

  async pricing(): Promise<Record<string, unknown>> {
    return this.#request("GET", "/pricing");
  }

  async creditsBalance(): Promise<Record<string, unknown>> {
    return this.#request("GET", "/credits/balance");
  }

  // --- paid invoke: cap checked first, blocked ops refused first ---

  async invoke(
    serviceId: string,
    operationId: string,
    input: Record<string, unknown> = {},
    options: InvokeOptions,
  ): Promise<Record<string, unknown>> {
    checkNotBlocked(serviceId, operationId);
    // Throws pre-network if the estimate is missing/invalid or over cap.
    this.ledger.authorize(options?.estimatedCostCredits);
    // maxCredits is the server-enforced per-call ceiling from the live
    // OpenAPI ServiceInvocation schema (verified 2026-12-11): the call
    // runs only when its up-front price fits, else 409, nothing charged.
    // Belt and braces with the client-side ledger above.
    const body = {
      operationId,
      input: input ?? {},
      maxCredits: options.estimatedCostCredits,
    };
    return this.#request(
      "POST",
      `/services/${encodeURIComponent(serviceId)}/invoke`,
      body,
      options.idempotencyKey ?? `vercel-hivemindos-${randomId()}`,
    );
  }
}

function randomId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
