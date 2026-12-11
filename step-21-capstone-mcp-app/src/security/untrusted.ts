/**
 * Untrusted text.
 *
 * Anything that came from outside the model's own reasoning (database rows,
 * CSV imports, event payloads, customer or product names) is data. It is
 * wrapped in a marker the model can see, with control characters removed and
 * a length cap, so an instruction hidden in a customer name reads as "this is
 * a quoted value", never as a fresh instruction.
 *
 * This is one layer. The real protection is architectural: the server has no
 * code path that turns model text into SQL or into a tool call. Writes only
 * happen through validated tools whose arguments come from the model, and the
 * database enforces the tenant with row-level security.
 */
const MAX_UNTRUSTED_LENGTH = 500;

export function untrusted(value: string, source: string): string {
  const clean = value
    // A line break would let a note start what looks like a new sentence.
    .replace(/[\r\n\t]+/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .slice(0, MAX_UNTRUSTED_LENGTH);
  return `[untrusted ${source}: ${clean}]`;
}

/** Marks every string field of a row, keeping the keys and numbers intact. */
export function untrustedRow(
  row: Record<string, unknown>,
  source: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      typeof value === "string" ? untrusted(value, `${source}.${key}`) : value,
    ]),
  );
}
