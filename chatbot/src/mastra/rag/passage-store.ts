import { google } from "@ai-sdk/google";
import { LibSQLVector } from "@mastra/libsql";

// The passage vectors: written once by scripts/1-setup/index-passages.ts, read by the search step.
// Search is the same in both versions (A and B), so both read this one store.

// An absolute path from .env, so the script and the server open the same file.
// Mastra: relative paths resolve from each process's working directory, which may differ.
const url = process.env.VECTORS_DB_URL;
if (!url)
  throw new Error(
    "VECTORS_DB_URL is not set. Add it to .env, e.g. file:/absolute/path/to/poc/chatbot/vectors.db",
  );
if (url.startsWith("file:") && !url.startsWith("file:/"))
  throw new Error("VECTORS_DB_URL must be an absolute path: file:/...");

export const passageStore = new LibSQLVector({ id: "passage-store", url });
export const PASSAGE_INDEX = "passages";

// k: how many passages search returns per question; D3 + D4 then judge each one.
// 18 = the smallest k after which recall stops rising (12 tuning questions, 2026-10-28).
export const TOP_K = 18;

// Passages and questions must use the same embedding model, or their vectors cannot be compared.
export const embeddingModel = google.embedding("gemini-embedding-2");
export const EMBEDDING_DIMENSION = 3072; // gemini-embedding-2's default size

// Google's question-answering format for gemini-embedding-2: one label for each side.
export const documentText = (suttaName: string, text: string) =>
  `title: ${suttaName} | text: ${text}`;
export const queryText = (question: string) =>
  `task: question answering | query: ${question}`;
