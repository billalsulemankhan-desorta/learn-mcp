import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, testEmbed } from "../src/embeddings";

export function embedderLabel(): "workers-ai" | "test" {
  return process.env.WORKERS_AI_API_TOKEN ? "workers-ai" : "test";
}

/**
 * Embeddings for Node scripts (embed, eval). The Worker uses the AI binding;
 * a script cannot, so it calls the same model over Workers AI's REST API with
 * a token kept in .dev.vars. Without a token it uses the deterministic test
 * embedder, so CI needs no network.
 */
export async function embedForScript(texts: string[]): Promise<number[][]> {
  const token = process.env.WORKERS_AI_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;

  if (!token) {
    console.log("WORKERS_AI_API_TOKEN is not set: using the deterministic test embedder.");
    return texts.map(testEmbed);
  }
  if (!accountId) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID is required when WORKERS_AI_API_TOKEN is set.");
  }

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBEDDING_MODEL}`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: texts }),
    },
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Workers AI embedding failed (${response.status}): ${detail}`);
  }

  const payload = (await response.json()) as { result?: { data?: number[][] } };
  const data = payload.result?.data;
  if (!Array.isArray(data) || data.length !== texts.length) {
    throw new Error("Workers AI returned an unexpected embedding response.");
  }
  for (const vector of data) {
    if (vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding has ${vector.length} dimensions, expected ${EMBEDDING_DIMENSIONS}.`,
      );
    }
  }
  return data;
}
