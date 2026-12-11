# chatbot

The two bots of the POC, as Mastra workflows, plus the test sets and the eval scripts.
Setup and the results: see the [main README](../../README.md). The rules of the comparison: [METHOD.md](../METHOD.md).

## The bot code (`src/mastra/`)

| Path | What it is |
| --- | --- |
| `workflows/chatbot-llm.ts` | Bot A: every decision is a Gemini call with structured output. |
| `workflows/chatbot-jev.ts` | Bot B: the same steps, with the decisions made by Jev. |
| `decisions/*-llm.ts`, `decisions/*-jev.ts` | The decision points of each version: input guardrail and routing (D1, D2), passage checks (D3, D4), citation check (D5). The questions, thresholds and truth tables match between the two. |
| `agents/writer.ts` | The writer: the LLM that writes the answer and its claims. Shared by A and B. |
| `rag/passage-store.ts` | The vector store, the embedding model and the text formats. Shared by A and B and by the indexing script. |
| `scorers/` | The answer-eval judges as Mastra scorers: an LLM judge and a Jev judge, one key point at a time. |
| `gateways/typesafe-pricing.ts` | A pricing-only custom gateway, so Mastra Studio can show Jev's cost. |
| `data/passages.review.md` | How the 45 passages were cut from the source. The text itself (`passages.ts`) is built by `pnpm run fetch-passages` and is not in git. |
| `index.ts` | Registers the workflows, the agents, the scorers and the pricing gateway with Mastra. |

The two versions do not share decision code on purpose. Each version can be read from top to bottom, and a diff
of the two files shows what differs.

## Test sets (`eval/`)

`test-set-v1.ts`, `test-set-v2.ts` and `test-set-v3.ts` hold 50 cases each, with a label for every decision and
the key points of a good answer. v3 is the final test set; v1 and v2 became tuning sets (see [METHOD.md](../METHOD.md)).
`judge-answer-key-v1.ts` holds our reference labels for the judge test in round 1.

## Scripts

Every script, its command and its output: [scripts/README.md](scripts/README.md).
