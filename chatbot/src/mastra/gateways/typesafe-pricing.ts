import { MastraModelGateway, type ProviderConfig } from "@mastra/core/llm";

// Jev's price for Mastra's cost metrics (Studio: model cost, the trace list's estimated-cost column).
// Mastra prices a model call from models.dev, and models.dev has no TypeSafe entry, so every Jev call had
// `estimatedCost: null` while the Gemini calls had a cost. Mastra's custom-gateway page: "A gateway price is used
// only when models.dev has none for that provider and model ID, and then it applies to every call with those IDs,
// including direct calls." Our Jev calls are direct (typeSafeAi.decisionModel), with provider "typesafe.decision".
// The key is "typesafe", not "typesafe.decision": @mastra/observability 1.21.0 turns a gateway's provider key into
// "typesafe-decision" when it builds the price list, but looks a call up as "typesafe.decision" or its base,
// "typesafe" (the part before the dot), so only the base key matches.
// This gateway only gives prices. It routes no model: Mastra sends a model string to a gateway only when the string
// starts with the gateway's id ("typesafe-pricing/…"), and nothing in our code uses that prefix.
// Price (TypeSafe's Models page, checked 2026-10-30): "$42 / $0.042" per Btok / per Mtok, and "You pay per input
// token. Output tokens are free." Stored costs are not recalculated, so only calls after this change get a cost.
// Output is priced at $0.000000001 per 1M tokens, not 0: @mastra/observability 1.21.0 drops a price without a
// positive output rate (toRates: `return rates.input_tokens && rates.output_tokens ? rates : null`), and then every
// Jev call stays at "no_matching_model". At ~1,200 output tokens per chat this adds about $0.000000000001.
export class TypeSafePricingGateway extends MastraModelGateway {
  readonly id = "typesafe-pricing";
  readonly name = "TypeSafe prices (cost metrics only)";

  async fetchProviders(): Promise<Record<string, ProviderConfig>> {
    return {
      typesafe: {
        name: "TypeSafe decision models",
        models: ["jev-1.14.0"],
        apiKeyEnvVar: "TYPESAFE_AI_API_KEY", // the name @ai-sdk/typesafe-ai reads
        gateway: this.id,
        pricing: { "jev-1.14.0": { input: 0.042, output: 1e-9 } },
      },
    };
  }

  buildUrl(): undefined {
    return undefined;
  }

  async getApiKey(): Promise<string> {
    throw new Error("typesafe-pricing only gives prices; call Jev through @ai-sdk/typesafe-ai");
  }

  resolveLanguageModel(): never {
    throw new Error("typesafe-pricing only gives prices; call Jev through @ai-sdk/typesafe-ai");
  }
}
