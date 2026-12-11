export const MAX_POLICY_CONTENT_CHARS = 8000;
export const MAX_POLICY_RULES = 40;

/**
 * Splits a policy document into one passage per numbered rule. A rule keeps
 * its number in the source, so a citation can point at a document and line.
 */
export function splitPolicyDocument(content: string): string[] {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const rules: string[] = [];
  let current = "";
  for (const line of lines) {
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (numbered) {
      if (current) rules.push(current);
      current = numbered[1].trim();
    } else if (current) {
      current = `${current} ${line}`;
    } else {
      current = line;
    }
  }
  if (current) rules.push(current);
  return rules.filter(Boolean);
}

/** Returns a clear error message for a document the server refuses. */
export function validatePolicyDocument(content: string): string | null {
  if (content.length > MAX_POLICY_CONTENT_CHARS) {
    return `The document is too large (${content.length} characters, maximum ${MAX_POLICY_CONTENT_CHARS}). Split it into smaller documents.`;
  }
  const rules = splitPolicyDocument(content);
  if (rules.length === 0) {
    return "The document has no rules. Write one rule per numbered line, such as 1. ...";
  }
  if (rules.length > MAX_POLICY_RULES) {
    return `The document has too many rules (${rules.length}, maximum ${MAX_POLICY_RULES}). Split it into smaller documents.`;
  }
  return null;
}

/** Similarity thresholds: the lowest score accepted before abstaining. */
export const POLICY_THRESHOLD = 0.6;
export const PRODUCT_THRESHOLD = 0.4;

/**
 * The deterministic test embedder scores differently from bge-m3, so the
 * eval and tests use a lower threshold. The real threshold is tuned in
 * NOTES.md from the measured run.
 */
export function policyThreshold(embedder: "workers-ai" | "test"): number {
  return embedder === "test" ? 0.3 : POLICY_THRESHOLD;
}

export function productThreshold(embedder: "workers-ai" | "test"): number {
  return embedder === "test" ? 0.2 : PRODUCT_THRESHOLD;
}
