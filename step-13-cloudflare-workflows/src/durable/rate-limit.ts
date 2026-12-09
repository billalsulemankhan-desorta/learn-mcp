export const WRITE_LIMIT = 20;
export const WRITE_WINDOW_MS = 60_000;

export interface WriteTokenResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/**
 * A sliding-window token check. Pure, so the Durable Object can store the
 * returned timestamps and a test can replay truly simultaneous calls.
 */
export function takeToken(timestamps: number[], now: number): WriteTokenResult & { timestamps: number[] } {
  const recent = timestamps
    .filter((timestamp) => now - timestamp < WRITE_WINDOW_MS)
    .sort((a, b) => a - b);

  if (recent.length >= WRITE_LIMIT) {
    // The oldest call in the window is the first to expire.
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: Math.max(1, WRITE_WINDOW_MS - (now - recent[0])),
      timestamps: recent,
    };
  }

  return {
    allowed: true,
    remaining: WRITE_LIMIT - recent.length - 1,
    retryAfterMs: 0,
    timestamps: [...recent, now],
  };
}
