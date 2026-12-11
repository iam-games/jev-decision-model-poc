import { typeSafeAi } from "@ai-sdk/typesafe-ai";
import { Classifier } from "@mastra/core/classifier";
import { createScorer } from "@mastra/core/evals";
import { COVERED_RULE, prepare, reasonLines, type Prepared } from "./key-points";

// The Jev judge as a Mastra scorer (answer eval): one Classifier request per answer, with one Noul per key point
// ("Does `answer` state this key point: …?"). The same questions as the v1 Jev judge
// (scripts/4-answer-eval/judge-jev.ts). Not createClassifierScorer(): it "adapts one constructor-configured
// `Classifier` question", and our key points change from item to item. So a function step calls decide() itself.
// Mastra: "Omit `questions` from the constructor when the question set changes between evaluations."
const JUDGE_MODEL = "jev-1.14.0"; // pinned, the same model as version B of the bot
// TypeSafe's Noul page: "A good starting point is 0.7 for yes and 0.3 for no. Often you only care whether the answer
// is yes, and 0.7 is the only threshold you need." Fixed in v1 before any result.
export const COVERED_AT = 0.7;

const judge = new Classifier({ id: "key-points-jev", model: typeSafeAi.decisionModel(JUDGE_MODEL) });

interface JevResult {
  probabilities: number[]; // P(yes) per key point
  inputTokens?: number; // Jev bills input tokens only (TypeSafe's Models page)
  outputTokens?: number;
}

export const keyPointsJev = createScorer({
  id: "key-points-jev",
  description: "Answer eval, Jev judge: key points with P(yes) ≥ 0.7 ÷ key points",
})
  .preprocess(({ run }) => prepare(run))
  .analyze(async ({ results }): Promise<JevResult> => {
    const p = results.preprocessStepResult as Prepared;
    const questions = Object.fromEntries(
      p.keyPoints.map((text, i) => [
        `kp${i + 1}`,
        { type: "boolean" as const, instructions: `Does \`answer\` state this key point: ${text}`, criteria: COVERED_RULE },
      ]),
    );
    const result = await judge.decide({ state: { question: p.question, answer: p.answer }, questions, maxRetries: 0 });
    const probabilities = p.keyPoints.map((_, i) => {
      const answer = result.answers[`kp${i + 1}`];
      // A refused or missing question has no probability: the whole call counts as failed (TypeSafe's skill).
      if (!answer || answer.type === "refusal" || typeof answer.probability !== "number")
        throw new Error(`no probability for kp${i + 1}`);
      return answer.probability;
    });
    return { probabilities, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens };
  })
  .generateScore(({ results }) => {
    const { probabilities } = results.analyzeStepResult as JevResult;
    return probabilities.filter((pr) => pr >= COVERED_AT).length / probabilities.length;
  })
  .generateReason(({ results }) => {
    const p = results.preprocessStepResult as Prepared;
    const { probabilities } = results.analyzeStepResult as JevResult;
    return reasonLines(
      p.keyPoints,
      probabilities.map((pr) => pr >= COVERED_AT),
      probabilities.map((pr) => `P ${pr.toFixed(2)}`),
    );
  });
