/**
 * Example: give a model the HivemindOS tools.
 *
 *   export HIVEMINDOS_API_KEY="hmos_live_..."   # server-side only
 *   export HIVEMINDOS_MAX_SPEND_CREDITS="100"   # omit/0 = no paid calls
 *
 * Swap `model` for any Vercel AI SDK model provider you use. With the
 * cap unset (0), the model can still use the free read-only tools;
 * hivemindos_invoke will be refused before any network traffic.
 */
import { generateText, type LanguageModel } from "ai";

import { hivemindosTools } from "../src/index.js";

export async function run(model: LanguageModel): Promise<string> {
  const { text } = await generateText({
    model,
    tools: hivemindosTools(),
    prompt:
      "Check HivemindOS pricing and the hive-research capabilities, " +
      "then summarize what a research analysis would cost. " +
      "Do not invoke anything paid unless it fits the spend cap.",
  });
  return text;
}
