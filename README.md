# Decision model POC: LLM only vs LLM + Jev

We built one small Thai + English RAG chatbot twice and measured both on the same test cases.

- **A — LLM only:** an LLM (Gemini) makes every decision in the pipeline.
- **B — LLM + Jev:** [Jev](https://docs.typesafe.ai/models), TypeSafe's decision model, makes the small decisions
  (is this message an attack? is this passage relevant? does this passage support this claim?). The LLM still writes
  the answer.

We compared cost, latency and quality. We also tested Jev as an eval judge, next to an LLM judge.

## Results (final run, `eval-v3`)

50 new test cases, 25 Thai and 25 English, 3 runs per case and version.

| | A — LLM only | B — LLM + Jev | Verdict |
| --- | --- | --- | --- |
| Time per chat (mean) | 7.8 s | 2.6 s | B better |
| Cost per chat (mean) | $0.00260 | $0.00095 | B better |
| Outcome accuracy | 0.94 | 0.89 | no clear difference |
| Completeness (LLM judge / Jev judge, 19 cases) | 0.77 / 0.79 | 0.72 / 0.72 | no clear difference |

- **B was about 3× faster and about 2.7× cheaper.** No quality difference was outside the noise, but every quality
  number of A was a little higher. Time and cost gave the same verdict in all three rounds (v1, v2, v3).
- **B's weak spot:** English questions over Thai passages. There, Jev's relevance and evidence probabilities often
  fell in the middle (0.3–0.7), and our thresholds dropped the needed passage.
- **Jev as a judge:** in round 1, against our own labels, Jev judged at least as well as the LLM judge (κ 0.82 vs
  0.73; the gap is within the noise) and was about 90× cheaper. In the final run the two judges agreed on 96% of
  272 checks (κ 0.89).

Full results: [poc/results/01-chatbot.md](poc/results/01-chatbot.md) (the chatbot) and
[poc/results/02-eval.md](poc/results/02-eval.md) (the judges). A report in Thai:
[poc/results/00-report-th.md](poc/results/00-report-th.md). The rules we followed: [poc/METHOD.md](poc/METHOD.md).

## What is in this repo

```
poc/
  METHOD.md         the rules of the comparison: fair baseline, freeze, tuning sets, cost
  chatbot/          the two bots (Mastra workflows), the test sets and the eval scripts
  decision-calls/   the first hand calls to Jev, before the chatbot; its cases are the first tuning cases
  results/          reports and summary tables for every eval round (eval-v1..v3) and tuning round (tune-t1..t4)
  slides/           the presentation (HTML, Thai)
```

## What is not in this repo, and why

The corpus is the Thai Siam Rath text of three suttas (SN 56.11, SN 22.59, SN 35.28), from
[SuttaCentral](https://suttacentral.net/sn56.11/th/siam_rath). We found no licence for this text, so we do not
publish it. Because of that, these files are not here:

- `poc/chatbot/src/mastra/data/passages.ts`, the 45 passages. `pnpm run fetch-passages` downloads the text from
  SuttaCentral and rebuilds the file. It checks every passage against a SHA-256 hash, so you get exactly the text
  the POC used.
- The raw run logs (`poc/results/*/runs/*.jsonl`). The bot quotes its sources, so the logs contain the corpus. The
  summary tables in `poc/results/` hold every number. To compute them again, run the bots again.
- The test-set review pages (`poc/chatbot/eval/review/`). `pnpm run review-test-set` builds them locally.

All three paths are in `.gitignore`.

Commit ids in the result files (for example `46b82a4`) refer to the original working repo, which is not public.

## How to run it

You need Node.js 22.18 or later (the scripts are `.ts` files run by plain `node`, which needs
[type stripping on by default](https://nodejs.org/api/typescript.html)), pnpm, a Google Gemini API key and a TypeSafe API key.

```sh
cd poc/chatbot
pnpm install
cp .env.example .env              # then fill in the keys and VECTORS_DB_URL
pnpm run fetch-passages           # downloads the corpus and builds passages.ts
pnpm run index-passages           # embeds the 45 passages into vectors.db (once)
pnpm run dev                      # Mastra Studio on http://localhost:4111
```

With the server running, ask both bots one question and see every decision:

```sh
pnpm run run-bots -- --ask "What is the middle way?"
```

The full eval run, the eval scripts and their outputs are described in
[poc/chatbot/scripts/README.md](poc/chatbot/scripts/README.md). The full run (`pnpm run run-bots`) checks that the
bot code in `src/` matches the git tag `eval-v3`, and calls paid APIs for 300 runs.

## Built with

[Mastra](https://mastra.ai) (workflows, Studio, scorers), the [AI SDK](https://ai-sdk.dev), Google Gemini
(`gemini-3.5-flash-lite` for the bots and the writer, `gemini-3.8-flash` for the LLM judge, `gemini-embedding-2`
for search), TypeSafe Jev (`jev-1.14.0`), and libSQL for the vector store.
