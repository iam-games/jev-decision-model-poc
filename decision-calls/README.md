# decision-calls

The first hand calls to Jev, before the chatbot was built. Two small scripts send the same hand-written cases
([cases.ts](cases.ts)) to the models and check the answers against our expected labels.

| Script | Command | What it does |
| --- | --- | --- |
| `01-jev-raw.ts` | `pnpm run jev-raw` | Jev through TypeSafe's own SDK (`@typesafe-ai/sdk`). |
| `02-ai-sdk.ts` | `pnpm run ai-sdk` | The same cases to Jev and to Gemini through the AI SDK decision adapter. |

Setup: `pnpm install`, then copy `.env.example` to `.env` and fill in the keys.

These cases were also the first tuning cases of the chatbot. Its scope wording and thresholds were tuned on them,
never on a test set. Some files call them "the M3 cases".
