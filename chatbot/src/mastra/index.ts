import { Mastra } from "@mastra/core/mastra";
import { LibSQLStore } from "@mastra/libsql";
import { DuckDBStore } from "@mastra/duckdb";
import { MastraCompositeStore } from "@mastra/core/storage";
import {
  MastraStorageExporter,
  Observability,
  SensitiveDataFilter,
} from "@mastra/observability";
import { writer } from "./agents/writer";
import { citationCheckLlm } from "./decisions/citation-check-llm";
import { inputGuardrailRoutingLlm } from "./decisions/input-guardrail-routing-llm";
import { ragClassifierLlm } from "./decisions/rag-classifier-llm";
import { TypeSafePricingGateway } from "./gateways/typesafe-pricing";
import { keyPointsJev } from "./scorers/key-points-jev";
import { keyPointsLlm } from "./scorers/key-points-llm";
import { chatbotJev } from "./workflows/chatbot-jev";
import { chatbotLlm } from "./workflows/chatbot-llm";

export const mastra = new Mastra({
  bundler: {
    externals: ["@duckdb/node-bindings"],
  },
  agents: {
    writer,
    inputGuardrailRoutingLlm,
    ragClassifierLlm,
    citationCheckLlm,
  },
  workflows: { chatbotLlm, chatbotJev },
  // The answer-eval judges. Registered so experiments (scripts and Studio) can name them by id.
  scorers: { keyPointsLlm, keyPointsJev },
  // Jev's price for the cost metrics: models.dev has none (see gateways/typesafe-pricing.ts).
  gateways: { typesafePricing: new TypeSafePricingGateway() },
  storage: new MastraCompositeStore({
    id: "composite-storage",
    default: new LibSQLStore({
      id: "mastra-storage",
      url: process.env.TURSO_DATABASE_URL || "file:./mastra.db",
      authToken: process.env.TURSO_AUTH_TOKEN || undefined,
    }),
    domains: {
      observability: await new DuckDBStore().getStore("observability"),
    },
  }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: "mastra",
        exporters: [new MastraStorageExporter()],
        spanOutputProcessors: [new SensitiveDataFilter()],
      },
    },
  }),
});
