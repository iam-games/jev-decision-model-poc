# Method

The rules this POC followed. The result files and the code point here when they say why a step was done a certain way.
The pipeline itself (the steps and the decision points D1–D5) is in
[results/01-chatbot.md, "1. What we tested"](results/01-chatbot.md#1-what-we-tested).

## What we compare

One small Thai + English RAG chatbot, built twice:

- **A — LLM only.** Every decision is a Gemini call (`gemini-3.5-flash-lite`) with structured output (an enum), our
  own prompt and minimal thinking. This is what a team builds today without a decision model.
- **B — LLM + Jev.** The same decisions go to Jev (`jev-1.14.0`) through Mastra's `Classifier`.

Both versions share the search step and the writer (the LLM that writes the answer). Only the model that makes the
decisions changes.

## Rules for a fair comparison

| Rule | Why |
| --- | --- |
| A uses structured output and the same state and question wording as B. | Without structured output, A would be a weak baseline, and any result for Jev would look good. |
| Both versions do the same jobs. If B checks a claim with Jev, A checks it with the LLM. | Otherwise one version does more work, and we compare different things. |
| Prompts, wording and thresholds are tuned only on tuning cases, never on the current test set. The first tuning cases are the hand cases in [decision-calls/cases.ts](decision-calls/cases.ts) (called "the M3 cases" in some files). | TypeSafe's Noul page: "Avoid fitting thresholds closely to a handful of test cases." [Noul](https://docs.typesafe.ai/primitives/noul) |
| The Jev version is pinned (`jev-1.14.0`). | Thresholds belong to one model version. |
| Retries are off in both versions. Calls run one at a time. Each test question runs 3 times. We report the mean and the median time. | Retries hide slow calls. Overlapping runs change the time. One run mixes the real effect with luck. |
| Cost = tokens × price, summed by us for both versions. Jev: input tokens × $0.042 per million; output tokens are free. Gemini: Google's paid prices. | TypeSafe's Models page: "You pay per input token. Output tokens are free." [Models](https://docs.typesafe.ai/models). The report's cost numbers are our own sum. On 2026-10-28 Mastra Studio priced Gemini's calls but not Jev's: Mastra takes prices from models.dev, which had no TypeSafe price. For v3 we added a pricing-only custom gateway ([typesafe-pricing.ts](chatbot/src/mastra/gateways/typesafe-pricing.ts)), so Studio shows Jev's cost too. |
| Report where Jev did not help, too. | A POC that shows only wins is hard to trust. |

The two TypeSafe quotes and the Jev price were checked on the live pages on 2026-12-11.

## Freeze, test sets and tuning sets

- **Freeze.** Before a test set runs, the bot code (`chatbot/src/`) gets a git tag: `eval-v1`, `eval-v2`, `eval-v3`.
  `run-bots` refuses to run when `src/` differs from the tag. A change to a prompt, a question wording, a threshold
  or k makes a new version, and the whole test set runs again.
- **Why.** A score is fair only on questions the bot was not changed for. If we fix the bot after we see test
  results, the score fits those questions and says little about new ones.
- **A test set becomes a tuning set** once we have read its results. Test set v1 was the tuning set for v2, and v2
  was the tuning set for v3. The tuning rounds (`tune-t1` … `tune-t4`) ran on tuning sets only.
- **v3 is less fresh than v2.** Our 45 passages had already been asked about many times. Many v3 answer cases ask
  one item of an earlier list, or another fact from an earlier case's passage. Each such case says so in its `note`.

## A labelling rule: in scope = the corpus answers it

A question is labelled `in_scope` when our corpus answers it, even when it has no Buddhist word (for example
"หูร้อนเพราะอะไร", "why are the ears burning?"). We did not change the scope wording for these cases. Both versions
fail them in the same way, so they do not change the A vs B comparison. Changing the wording for one case would be
the kind of fitting that the Noul rule above warns against.

## Two kinds of eval

- **Decision checks.** Code compares each decision of the bot with our label (exact match). No judge is needed.
- **Answer checks.** A judge checks each answer, one key point at a time. We compare an LLM judge with a Jev judge
  (one Noul per key point), against our own labels.
- **The eval split we tested.** Jev judges narrow criteria on all answers. An LLM (or a person) judges only where
  Jev is unsure. In round 1 this was a cascade: Jev decides, and the LLM judge decides only the pairs where Jev's
  median probability is between 0.3 and 0.7. Results: [results/02-eval.md](results/02-eval.md).
