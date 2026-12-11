# Scripts

Eval tooling, not bot code. The bot is only the two workflows in `src/`. Run every command from `poc/chatbot`.
The folders are in run order. Scripts that call a model only save raw results; the two `eval-*` scripts call no
model, so you can run them again at any time, for free. They read the run logs, so they need a run of your own first.

Three kinds of output stay on your machine and are in `.gitignore`, because they contain the Thai corpus text,
which has no stated licence: `src/mastra/data/passages.ts`, the review pages in `eval/review/`, and the raw run
logs in `results/<run>/runs/`. The summary pages in `results/` are in git.

The answer-eval judges are Mastra scorers in `src/mastra/scorers/`, so Studio can also run them (Datasets → Run Experiment).

Two eval levels:
- **Decision eval** — code checks each decision (D1–D5), the outcome, time and cost of every run.
- **Answer eval** — judges check each text answer, one key point at a time. The judges are checked too.

```
1-setup          fetch-passages ──► src/mastra/data/passages.ts             downloads the corpus, checks each passage's SHA-256
                 index-passages ──► vector store (45 passages)
                 review-test-set ──► eval/review/test-set-v1.md                (--v2, --v3: the other sets)
2-run            run-bots ──► Mastra experiment "<run> A" / "<run> B"      bot + answer-eval scorers, traced (Studio)
                          └─► results/<run>/runs/*.jsonl                    the same runs, with scores: the eval scripts read these
                 run-bots --tune <name>                                     the same on test set v2 (now a tuning set), no freeze check
                 run-bots --ask "<question>" ──► screen only                  manual try, saves nothing
3-decision-eval  eval-decisions ──► results/eval-v3/decision-eval.md        reads runs/ (--v2, --v1: the older evals)
4-answer-eval    eval-answers ──► results/eval-v3/answer-eval.md            reads the scores in runs/ (--v2: eval-v2)
                 v1 only: judge-llm, judge-jev ──(judge-shared)──► results/eval-v1/judge-calls/*.jsonl
                          eval-answers-v1 ──► results/eval-v1/answer-eval.md   reads judge-calls/
5-tune           compare-tune --run tune-<name> ──► results/tune-<name>/compare-eval-v2.md   eval-v2 vs a tuning round, case by case
6-cost           cost-from-metrics --run <run> ──► results/<run>/cost.md            bot cost per chat + judge cost per answer
```

| Folder | File | Command | Calls a model? | What it does |
| --- | --- | --- | --- | --- |
| 1-setup | `fetch-passages.ts` | `pnpm run fetch-passages` | no (downloads from SuttaCentral) | Builds `passages.ts` from SuttaCentral with the cut table `passage-cuts.json`. Stops and writes nothing if any passage differs from the POC's text. Run once, first. |
| 1-setup | `index-passages.ts` | `pnpm run index-passages` | yes (embeddings) | Embeds the 45 passages and stores them. Run once. |
| 1-setup | `review-test-set.ts` | `pnpm run review-test-set` (`-- --v2`, `-- --v3`) | no | Checks a test set's labels and its repeats of earlier questions, and builds one review page. |
| 2-run | `run-bots.ts` | `pnpm run run-bots` | yes (bots + judges) | The eval run: all test questions (test set v3) to A and B, 3 times each, one call at a time, through Mastra experiments (the workflow, then the scorers `key-points-llm` and `key-points-jev`). Saves every run. Refuses bot code that differs from the frozen tag. Needs `pnpm run dev`. |
| 2-run | `run-bots.ts` | `pnpm run run-bots -- --tune <name>` | yes (bots + judges) | A tuning round: the same on test set v2 (now a tuning set; `--set v1` for v1), 1 attempt, no freeze check. A new name for every round. |
| 2-run | `run-bots.ts` | `pnpm run run-bots -- --ask "<question>"` | yes (the bots) | Ask mode: one question to A and B at the same time, every decision printed. Saves nothing, no freeze check, times not fair. |
| 3-decision-eval | `eval-decisions.ts` | `pnpm run eval-decisions` | no | Decision eval of the final run (eval-v3): D1 (also per attack Noul), D2–D5, outcome, repeatability, time (mean and median), cost; run → case → version, then A − B. `-- --v2` and `-- --v1` rebuild the older pages. |
| 4-answer-eval | `eval-answers.ts` | `pnpm run eval-answers` | no | Answer eval of the final run (eval-v3; `-- --v2` rebuilds eval-v2): A vs B completeness from the two scorers' results saved in the runs; the two judges compared with each other; reply language. |
| 4-answer-eval | `judge-llm.ts` | `pnpm run judge-llm` | yes (gemini-3.8-flash) | v1 only. The LLM judge: ✓/✗ per key point, with quotes, 3 times per answer. |
| 4-answer-eval | `judge-jev.ts` | `pnpm run judge-jev` | yes (Jev) | v1 only. The Jev judge: one Noul per key point, ✓ when P ≥ 0.7, 3 times per answer. |
| 4-answer-eval | `judge-shared.ts` | – (helper) | – | v1 only. Loads the answers to judge and the judge records. |
| 4-answer-eval | `eval-answers-v1.ts` | `pnpm run eval-answers-v1` | no | v1 only. (a) each judge vs the answer key (κ); (b) A vs B completeness. |
| 5-tune | `compare-tune.ts` | `pnpm run compare-tune -- --run tune-<name>` (`--before tune-<earlier>`) | no | Before / after on a tuning set (found from the case ids): its eval run (eval-v2 for v2, eval-v1 for v1), or an earlier round with `--before`, vs one tuning round, per score and case by case. |
| 6-cost | `cost-from-metrics.ts` | `pnpm run cost-from-metrics -- --run <run>` (default eval-v3) | no | Cost of one run from Mastra's token metrics (needs `pnpm run dev`): bot A and B per chat, the LLM judge and the Jev judge per answer. The judges' tokens are not in the run files, so this is where their cost comes from. Nothing else may run on the server during the run: the run is found by its time window. |
