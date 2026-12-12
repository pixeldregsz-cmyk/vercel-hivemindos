/**
 * Vercel AI SDK tools for the HivemindOS SuperAgent API.
 *
 * Uses the current AI SDK tool shape:
 *   tool({ description, inputSchema: z.object(...), execute })
 * (`inputSchema` replaced the older `parameters` field in AI SDK 5.)
 *
 * All four tools share one spend-capped client, so the cap (default 0,
 * from HIVEMINDOS_MAX_SPEND_CREDITS) and the blocked money-moving
 * operation list apply to every model-initiated call. A model cannot
 * spend past the cap, and cannot reach wallet/trading/swap/signing/
 * top-up operations at all.
 */
import { tool } from "ai";
import { z } from "zod";

import { HivemindOSClient } from "./client.js";

/**
 * Build the HivemindOS tool set for `generateText` / `streamText`:
 *
 * ```ts
 * import { generateText } from "ai";
 * import { hivemindosTools } from "vercel-hivemindos";
 *
 * const { text } = await generateText({
 *   model,
 *   tools: hivemindosTools(),
 *   prompt: "...",
 * });
 * ```
 *
 * Pass a preconfigured client to share one ledger across agents or to
 * inject a transport in tests. Otherwise a client is created from the
 * environment (HIVEMINDOS_API_KEY required, spend cap default 0).
 */
export function hivemindosTools(client: HivemindOSClient = new HivemindOSClient()) {
  return {
    hivemindos_capabilities: tool({
      description:
        "List the capabilities/operations a HivemindOS SuperAgent service " +
        "offers (read-only, free). Check this before invoking a service.",
      inputSchema: z.object({
        serviceId: z
          .string()
          .describe("Service id, e.g. 'hive-research'."),
      }),
      execute: async ({ serviceId }) => client.listCapabilities(serviceId),
    }),

    hivemindos_pricing: tool({
      description:
        "Get current HivemindOS SuperAgent API pricing (read-only, free). " +
        "Use the quoted cost as estimatedCostCredits when invoking.",
      inputSchema: z.object({}),
      execute: async () => client.pricing(),
    }),

    hivemindos_credits_balance: tool({
      description:
        "Get the HivemindOS Agent Credits balance for the configured API " +
        "key (read-only, free).",
      inputSchema: z.object({}),
      execute: async () => client.creditsBalance(),
    }),

    hivemindos_invoke: tool({
      description:
        "Invoke a HivemindOS SuperAgent service operation (research, " +
        "memory, web data, models). Paid: requires estimatedCostCredits " +
        "from pricing, and is refused before sending if it would exceed " +
        "the operator's spend cap (default 0 = paid calls off). Wallet, " +
        "trading, swap, signing, transfer, and top-up operations are " +
        "always refused.",
      inputSchema: z.object({
        serviceId: z.string().describe("Service id, e.g. 'hive-research'."),
        operationId: z
          .string()
          .describe("Operation id within the service, e.g. 'analyses.create'."),
        input: z
          .record(z.string(), z.unknown())
          .default({})
          .describe("Operation input object, per the service's capabilities."),
        estimatedCostCredits: z
          .number()
          .int()
          .min(0)
          .describe(
            "Quoted cost in Agent Credits from hivemindos_pricing. " +
              "Also sent as the server-enforced maxCredits ceiling.",
          ),
      }),
      execute: async ({ serviceId, operationId, input, estimatedCostCredits }) =>
        client.invoke(serviceId, operationId, input, { estimatedCostCredits }),
    }),
  };
}

export type HivemindOSTools = ReturnType<typeof hivemindosTools>;
