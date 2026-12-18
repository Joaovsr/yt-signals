import OpenAI from "openai";
import { normalizeDedupKey } from "./preprocessing.js";

const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
const DEFAULT_DIMENSIONS = 256;
const DEFAULT_MAX_BATCH_ITEMS = 1000;
const DEFAULT_MAX_BATCH_CHARS = 240_000;

export function normalizeVector(values) {
  const vector = values instanceof Float32Array ? new Float32Array(values) : Float32Array.from(values);
  let normSq = 0;
  for (let index = 0; index < vector.length; index += 1) {
    const value = vector[index];
    if (!Number.isFinite(value)) {
      throw new Error("Embedding vector contains non-finite values");
    }
    normSq += value * value;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let index = 0; index < vector.length; index += 1) {
      vector[index] *= inv;
    }
  }
  return vector;
}

export function createOpenAIEmbedder({
  apiKey,
  timeout,
  client = new OpenAI({ apiKey, timeout }),
  model = DEFAULT_EMBEDDING_MODEL,
  dimensions = DEFAULT_DIMENSIONS,
  maxBatchItems = DEFAULT_MAX_BATCH_ITEMS,
  maxBatchChars = DEFAULT_MAX_BATCH_CHARS,
} = {}) {
  return {
    model,
    dimensions,
    async embed(comments, { signal } = {}) {
      if (!Array.isArray(comments) || comments.length === 0) {
        return [];
      }

      const uniqueTexts = [];
      const keyToUniqueIndex = new Map();
      const commentToUniqueIndex = new Array(comments.length);

      for (let index = 0; index < comments.length; index += 1) {
        const text = typeof comments[index] === "string" ? comments[index] : comments[index].text;
        const key = (typeof comments[index] === "object" && comments[index]?.dedupKey)
          ? comments[index].dedupKey
          : normalizeDedupKey(text);
        let uniqueIndex = keyToUniqueIndex.get(key);
        if (uniqueIndex === undefined) {
          uniqueIndex = uniqueTexts.length;
          keyToUniqueIndex.set(key, uniqueIndex);
          uniqueTexts.push(text);
        }
        commentToUniqueIndex[index] = uniqueIndex;
      }

      const uniqueVectors = new Array(uniqueTexts.length);
      const batches = buildBatches(uniqueTexts, maxBatchItems, maxBatchChars);

      for (const batch of batches) {
        const request = {
          model,
          input: batch.texts,
          encoding_format: "float",
        };
        if (Number.isInteger(dimensions) && dimensions > 0) {
          request.dimensions = dimensions;
        }
        const response = await client.embeddings.create(request, { signal });
        const items = response?.data;
        if (!Array.isArray(items) || items.length !== batch.texts.length) {
          throw new Error("OpenAI embeddings response did not match input length");
        }

        const ordered = [...items].sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
        for (let offset = 0; offset < ordered.length; offset += 1) {
          const embedding = ordered[offset]?.embedding;
          if (!Array.isArray(embedding) || embedding.length === 0) {
            throw new Error("OpenAI embeddings response returned an empty vector");
          }
          uniqueVectors[batch.startIndex + offset] = normalizeVector(embedding);
        }
      }

      return commentToUniqueIndex.map((uniqueIndex) => uniqueVectors[uniqueIndex]);
    },
  };
}

function buildBatches(texts, maxItems, maxChars) {
  const batches = [];
  let startIndex = 0;
  let current = [];
  let currentChars = 0;

  for (let index = 0; index < texts.length; index += 1) {
    const text = texts[index];
    const length = text.length;
    if (
      current.length > 0
      && (current.length >= maxItems || currentChars + length > maxChars)
    ) {
      batches.push({ startIndex, texts: current });
      startIndex = index;
      current = [];
      currentChars = 0;
    }
    current.push(text);
    currentChars += length;
  }

  if (current.length > 0) {
    batches.push({ startIndex, texts: current });
  }
  return batches;
}
