import { embedV4 } from "@mastra/core/vector";
import { passages } from "../../src/mastra/data/passages.ts";
import {
  documentText,
  EMBEDDING_DIMENSION,
  embeddingModel,
  PASSAGE_INDEX,
  passageStore,
  queryText,
} from "../../src/mastra/rag/passage-store.ts";

// Indexing, run once by hand (the server never does this): embed the 45 passages and store them.
// Run from poc/chatbot: pnpm run index-passages
// Safe to run again: upsert with the same ids replaces the rows instead of adding new ones.

// 1. Embed: one call per passage, so each passage gets its own vector.
const embedded = await Promise.all(
  passages.map((p) =>
    embedV4({ model: embeddingModel, value: documentText(p.suttaName, p.text) }),
  ),
);

// 2. Store: make the table if it is missing, then insert or replace the 45 rows.
await passageStore.createIndex({
  indexName: PASSAGE_INDEX,
  dimension: EMBEDDING_DIMENSION,
});
await passageStore.upsert({
  indexName: PASSAGE_INDEX,
  ids: passages.map((p) => p.id),
  vectors: embedded.map((e) => e.embedding),
  metadata: passages.map((p) => ({ suttaName: p.suttaName, text: p.text })),
});
console.log("index:", await passageStore.describeIndex({ indexName: PASSAGE_INDEX }));

// 3. Smoke test: one question, top 3. p41 should come first.
const question = "หูร้อนเพราะอะไร";
const { embedding } = await embedV4({ model: embeddingModel, value: queryText(question) });
const top = await passageStore.query({
  indexName: PASSAGE_INDEX,
  queryVector: embedding,
  topK: 3,
});
console.log(`top 3 for "${question}":`);
for (const r of top)
  console.log(`  ${r.id}  score ${r.score.toFixed(4)}  ${String(r.metadata?.text).slice(0, 40)}…`);
