# Result 2: Eval, one LLM judge vs Jev judges

> **In one line:** on 376 (answer, key point) checks, Jev judged at least as well as a strong LLM judge (κ 0.82 vs 0.73
> against our labels; the gap is within the noise), about 25× faster and about 90× cheaper. A cascade (Jev first, the LLM
> judge only for Jev's unsure 5%) scored κ 0.84 for a tenth of the LLM judge's cost.
> In the final run (v3) both judges ran as Mastra scorers: they agreed on 96% of 272 checks (κ 0.89), both found no
> completeness difference between A and B, and the Jev judge cost about 1/70 of the LLM judge per answer.

Status: **judge accuracy measured in round 1 (v1, against our labels); rounds 2 and 3 (v2 2026-10-29, v3 2026-10-30)
used both judges as Mastra scorers** · Part 2 of 2: [1. Chatbot](01-chatbot.md) · **2. Eval**

## 0. The final run (v3)

The same two scorers as in v2 (below), unchanged, on eval-v3's answers. Each scorer ran once per answer.
All numbers: [eval-v3/answer-eval.md](eval-v3/answer-eval.md) and, for cost, [eval-v3/cost.md](eval-v3/cost.md).

| | Value |
|---|---|
| Answers judged | 120 (A 63, B 57), 272 (answer, key point) pairs, no scorer failure |
| Completeness A / B, LLM judge | 0.77 / 0.72, A − B +0.05 (−0.05 to +0.16): no clear difference |
| Completeness A / B, Jev judge | 0.79 / 0.72, A − B +0.07 (−0.04 to +0.18): no clear difference |
| The judges agree with each other | 261 of 272 pairs (0.96), κ 0.89; "covered" rate 0.77 for both |
| Jev's unsure band (P 0.3–0.7) | 10 pairs (4%); 4 of the 11 disagreements are in it |
| LLM "covered" verdicts with a quote not in the answer | 1 |
| **Cost per judged answer** (Mastra metrics) | **LLM judge $0.00212 · Jev judge $0.00003** |

- **Cost.** From Mastra's token metrics for the run's time window, split by trace root: the LLM judge used 46,255 input
  and 58,605 output tokens ($0.25446), the Jev judge 78,128 input tokens ($0.00328). The LLM judge's cost per answer is
  about 80% of one chat of bot A and 2.2× one chat of bot B; the Jev judge's is about 3% of one chat of bot B. In v1,
  most of the LLM judge's output was thinking (524 of 611 tokens per call).
- **Agreement rose from v2 (κ 0.74 → 0.89).** Our guess, not measured: writer v8/v9 answers state each fact more
  plainly, so fewer key points are borderline. v3 has no answer key, so this is agreement, not accuracy.
- **Not paired:** 5 cases (n06, n07, n08, n11, n48) have no scored answer in one version or both, so the completeness
  verdicts rest on 19 cases. The causes are in [01-chatbot.md](01-chatbot.md) §0.

## 0b. Round 2 (v2): the judges as Mastra scorers

**What changed.** The two judges became Mastra scorers with the same question and rule as in v1:
[key-points-llm.ts](../chatbot/src/mastra/scorers/key-points-llm.ts) (a judge prompt step, `gemini-3.8-flash`) and
[key-points-jev.ts](../chatbot/src/mastra/scorers/key-points-jev.ts) (a function step that calls Jev's Classifier, one Noul per key
point, covered at P ≥ 0.7). A dataset item holds the message as `input` and the key points as `groundTruth`; a run with
no answer is "not scorable" (skipped, not zero). run-bots runs each item through a Mastra experiment, so every run's
output, trace and both scores, with a reason line per key point, can be opened in Studio. Each scorer ran once per
answer (the 3 bot runs already repeat each case).

**Results** ([eval-v2/answer-eval.md](eval-v2/answer-eval.md), `pnpm run eval-answers`): 172 answers (A 87, B 85), 460 (answer, key
point) pairs, no scorer failure.

| | Value |
|---|---|
| Completeness A / B, LLM judge | 0.79 / 0.83, A − B −0.04 (−0.12 to +0.04): no clear difference |
| Completeness A / B, Jev judge | 0.83 / 0.83, A − B 0.00 (−0.09 to +0.09): no clear difference |
| The judges agree with each other | 424 of 460 pairs (0.92), κ 0.74; "covered" rate LLM 0.81, Jev 0.83 |
| Jev's unsure band (P 0.3–0.7) | 22 pairs (5%); 7 of the 36 disagreements are in it |
| LLM "covered" verdicts with a quote not in the answer | 0 |

v2 has **no answer key**, so these numbers show agreement, not accuracy; the judges' accuracy is round 1's (below).
The disagreements cluster: 21 of the 36 are in 5 key points, for example f05 key point 2 ("It leads to direct
knowledge"), which the LLM judge counted in all 6 answers and Jev in none (P 0.17–0.37). The two judges agreed less than
in v1 (κ 0.86 there); with no labels we cannot say which one is right on those key points.

## 1. What we tested (round 1, v1)

**The judge question.** For each answer and each key point of its test case: does the answer state every fact in
the key point? Yes or no. Any wording or language counts; a part of the key point does not. The judge does not
check if the answer is true: the code checks and D5 already look at the citations.

**Why per key point, not one overall score.** Our labels are per key point, so each verdict can be checked. The Jev
judges answer the same questions, so the comparison changes only the judge.

**The LLM judge** ([judge-llm.ts](../chatbot/scripts/4-answer-eval/judge-llm.ts)): `gemini-3.8-flash`, a different model from the
writer (3.5 Flash-Lite). One call per answer holds all its key points. For each key point, the judge first copies
the parts of the answer that state it, then gives the verdict; code checks that the quotes are in the answer.
Temperature 1.0 (Google's advice for Gemini 3), thinking "medium", structured output, no retry, 4 calls at a time.
Each answer is judged 3 times; the verdict is the majority of the 3.

**The Jev judge** ([judge-jev.ts](../chatbot/scripts/4-answer-eval/judge-jev.ts)): `jev-1.14.0`, the same model as version B. One request per
answer, with one Noul per key point ("Does `answer` state this key point: …?") and the LLM judge's rule as the Noul's
yes / no criteria. State `{ question, answer }`. Mastra's Classifier with per-call questions ("Omit `questions` from
the constructor when the question set changes between evaluations"). Covered when P(yes) ≥ 0.7, TypeSafe's starting
point; 3 attempts, the median P per pair; 4 calls at a time, no retry. Jev returns no quotes and does no reasoning.

**The cascade** (computed from the same calls, no new ones): Jev decides the pairs it is sure about; when its median P is
from 0.3 up to 0.7 ("Values between 0.3 and 0.7 can go to a person", TypeSafe's Noul page), the LLM judge's verdict is
used instead. All three rules were fixed before the Jev run.

## 2. Test cases (round 1, v1)

The 170 answers that the two versions gave on the 29 answer cases (50 cases × 3 runs, `eval-v1`; runs that ended
with no answer are not judged). The sources list under each answer is cut off: a key point that is only in a quoted
source was not said. 64 key points, 376 (answer, key point) pairs.

**Reference labels** ([judge-answer-key-v1.ts](../chatbot/eval/judge-answer-key-v1.ts)): Claude labelled all 376 pairs from the answer
text before any judge call, with the judge's rule, and wrote down the hard calls. 321 are "yes" (85%). Not a human
gold standard. A human spot check of 20 pairs (10 "yes", 10 "no", shuffled, without our labels) was planned;
`eval-answers-v1` builds its page. It was not done.

## 3. Results (round 1, v1)

| Judge | Agreement with our labels | Repeatability | p50 | Cost per 100 replies | Notes |
|---|---|---|---|---|---|
| One LLM judge (pure eval) | κ 0.73 (0.58 to 0.89), agreement 0.92 | 0.98 of pairs the same in all 3 attempts | 5.2 s (4 at a time) | $0.26 | 0 looser, 31 stricter errors. Quotes make each verdict checkable |
| Jev judge (eval + Jev) | κ 0.82 (0.68 to 0.96), agreement 0.95 | 0.99 | 0.2 s (4 at a time) | $0.0029 | 0 looser, 19 stricter errors. No quotes. 18 pairs (5%) unsure |
| Cascade: Jev, then the LLM judge for unsure pairs | κ 0.84 (0.70 to 0.97), agreement 0.95 | – | 0.2 s, + the LLM judge for 8% of answers | $0.023 | 0 looser, 17 stricter errors |

All numbers: [eval-v1/answer-eval.md](eval-v1/answer-eval.md) (`pnpm run eval-answers`). 510 judge calls, 0 failed. κ was
cross-checked with scikit-learn 1.9.1 `cohen_kappa_score` on the same verdicts: 0.7324, the same as ours.

| Majority verdict → | judge "covered" | judge "not covered" |
|---|---|---|
| our label "covered" (321) | 290 | 31 |
| our label "not covered" (55) | 0 | 55 |

**Is Jev better or just similar?** Paired by case (2,000 resamples of the 29 cases), Jev − LLM κ = +0.09 (0.01 to
0.21). But Jev agreed with 2 of the 4 labels we know are wrong (t17 A1 at P 0.97, t20 B3 at 0.75), and was unsure on
the other 2; the LLM judge caught all 4. With those 4 labels fixed (a sensitivity check done after the results, the
labels file is unchanged), κ is LLM 0.77, Jev 0.83, gap +0.06 (−0.05 to 0.18): **no clear difference**.

**Jev's unsure band** (median P 0.3–0.7): 18 of 376 pairs, in 8% of answers. It holds 11 of Jev's 19 errors. On the
358 sure pairs Jev agrees 0.98 with our labels (κ 0.91, 0 looser, 8 stricter). The two judges agree with each other on
358 of 376 pairs (κ 0.86).

## 4. What we learned (round 1, v1)

- **The judge is stricter than our labels, never looser.** All 31 disagreements go one way. We read all 31:
  - In 4 of them, the judge is clearly right and our label was wrong. The answer reverses the logic ("because it is
    not self, it leads to affliction" is not "if it were self, it would not lead to affliction": t20 B1/B3, t23 B2),
    or a garbled sentence says the opposite (t17 A1).
  - The other 27 depend on how literally "every fact" is read. The judge wants each listed item (all senses in
    t19, right view and right concentration in t18, the five names in t12). It also wants the general rule, not
    one example of it ("what is impermanent is suffering" in t08). We had accepted these.
  - 11 of the 31 are pairs we wrote down as hard calls before the run.
- **The quotes make the verdicts checkable:** 872 of 874 "covered" verdicts came with quotes that are really in the
  answer. A reviewer can see why the judge said yes.
- **Temperature 1.0 did not make it noisy:** 368 of 376 pairs had the same verdict in all 3 attempts.
- **The LLM judge is not cheap:** $0.0026 per answer. That is about the cost of running version A once ($0.0029), and twice
  the cost of running version B ($0.0013). Most of its output is thinking (524 of 611 tokens per call).

- **A narrow yes/no check did not need reasoning.** Jev (no reasoning, no quotes) matched a reasoning LLM judge on
  agreement and repeatability, at about 1/90 of the cost and 1/25 of the time. The LLM judge's edge is its quotes, which
  make every verdict checkable, and it caught all 4 of our label errors.
- **Jev helps more than it replaces.** The cascade sends only Jev's unsure 5% of pairs to the LLM judge and gets the best
  κ (0.84) at a tenth of the LLM judge's cost. This is the eval split of [METHOD.md](../METHOD.md) in numbers: the cheap judge
  everywhere, the expensive one where the cheap one is unsure.
- **A vs B completeness is the same with every label set:** LLM judge 0.74 / 0.71, Jev 0.77 / 0.78, cascade 0.78 / 0.78,
  our labels 0.82 / 0.82, all "no clear difference".

## 5. Limits of this test

- The reference labels come from an LLM (Claude), not yet checked by a person (the 20-pair spot-check is open). The LLM
  judge found 4 clear errors in them. Jev agreed with 2 of those errors, so part of Jev's higher κ is shared leniency
  with our labels.
- One task only: yes/no key-point checks on short answers. Deeper judgments (is the answer misleading, is the tone
  right) were not tested.
- The key points were written before the runs and are strict: some ask for a fact the question did not ask for
  (t04, t15). Both judges and both versions face the same key points.

## Code

- [judge-llm.ts](../chatbot/scripts/4-answer-eval/judge-llm.ts) — the LLM judge (`pnpm run judge-llm`)
- [judge-jev.ts](../chatbot/scripts/4-answer-eval/judge-jev.ts) — the Jev judge (`pnpm run judge-jev`)
- [eval-answers-v1.ts](../chatbot/scripts/4-answer-eval/eval-answers-v1.ts) — round 1: both judges and the cascade: agreement, repeatability, cost, A vs B completeness
  (`pnpm run eval-answers-v1` → [eval-v1/answer-eval.md](eval-v1/answer-eval.md))
- [key-points-llm.ts](../chatbot/src/mastra/scorers/key-points-llm.ts), [key-points-jev.ts](../chatbot/src/mastra/scorers/key-points-jev.ts) — the final run's judges as Mastra scorers
- [eval-answers.ts](../chatbot/scripts/4-answer-eval/eval-answers.ts) — the final run: completeness A vs B and the judges compared, from the scores saved in the runs
  (`pnpm run eval-answers` → [eval-v2/answer-eval.md](eval-v2/answer-eval.md))
- [judge-shared.ts](../chatbot/scripts/4-answer-eval/judge-shared.ts) — which answers are judged, and the answer text
- [cost-from-metrics.ts](../chatbot/scripts/6-cost/cost-from-metrics.ts) — the bots' and the judges' cost from Mastra's token metrics
  (`pnpm run cost-from-metrics -- --run eval-v3` → [eval-v3/cost.md](eval-v3/cost.md))
