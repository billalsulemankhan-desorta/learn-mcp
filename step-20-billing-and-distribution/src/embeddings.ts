/** The model the book uses: 1,024-dimension multilingual embeddings. */
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMENSIONS = 1024;

export type EmbedderName = "workers-ai" | "test";

/**
 * On the Worker the AI binding does the embedding. EMBEDDER=test selects the
 * deterministic test embedder so unit tests and CI need no network.
 */
export interface EmbeddingEnv {
  AI?: Ai;
  EMBEDDER?: string;
}

export function embedderName(env: EmbeddingEnv): EmbedderName {
  return env.EMBEDDER === "test" ? "test" : "workers-ai";
}

/**
 * Embeds texts with ONE model. A question and a passage are only comparable
 * when the same model made both vectors: each model has its own coordinate
 * system, so mixing them gives meaningless distances.
 */
export async function embedTexts(env: EmbeddingEnv, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const vectors =
    embedderName(env) === "test"
      ? texts.map(testEmbed)
      : await embedWithWorkersAi(env, texts);

  for (const vector of vectors) {
    if (vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding has ${vector.length} dimensions, expected ${EMBEDDING_DIMENSIONS}. Check that the model matches the vector(1024) columns.`,
      );
    }
  }
  return vectors;
}

async function embedWithWorkersAi(env: EmbeddingEnv, texts: string[]): Promise<number[][]> {
  if (!env.AI) {
    throw new Error(
      "The AI binding is not configured. Add it to wrangler.jsonc or set EMBEDDER=test for tests.",
    );
  }
  const result = (await env.AI.run(EMBEDDING_MODEL, { text: texts })) as {
    data?: number[][];
  };
  if (!Array.isArray(result?.data) || result.data.length !== texts.length) {
    throw new Error("Workers AI returned an unexpected embedding response.");
  }
  return result.data;
}

/**
 * Deterministic bag-of-words embedder: each token is hashed to one dimension.
 * It is not a real semantic model, but texts that share words land close
 * together, which is enough for tests and for the CI retrieval check. Light
 * stemming and stop-word removal keep common words from drowning the signal.
 */
export function testEmbed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const tokens = (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((token) => !TEST_STOPWORDS.has(token))
    .map(stemToken);
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    vector[Math.abs(hash) % EMBEDDING_DIMENSIONS] += 1;
  }
  return normalize(vector);
}

const TEST_STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being", "to", "of",
  "and", "or", "for", "in", "on", "at", "by", "with", "from", "as", "it", "its",
  "this", "that", "these", "those", "i", "you", "we", "they", "he", "she", "do",
  "does", "did", "can", "may", "must", "should", "would", "could", "will", "if",
  "what", "when", "where", "who", "how", "many", "much", "my", "our", "your",
  "their", "there", "here", "not", "no", "up", "out", "about", "get", "have",
]);

function stemToken(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 5 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function normalize(vector: number[]): number[] {
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return length === 0 ? vector : vector.map((value) => value / length);
}

/** pgvector takes a vector as text like [0.1,0.2,...]; parameters are never SQL. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let aLen = 0;
  let bLen = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    aLen += a[i] * a[i];
    bLen += b[i] * b[i];
  }
  const denom = Math.sqrt(aLen) * Math.sqrt(bLen);
  return denom === 0 ? 0 : dot / denom;
}
