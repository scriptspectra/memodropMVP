// Crypto-random delivery-jitter helpers shared by the session generator
// (initial schedule) and the delivery hook (failure-retry fresh offset).

export function cryptoRand(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 0xffffffff;
}

const MIN_WINDOW_MS = 30_000;        // ±30s minimum
const LONG_GAP_MS = 360 * 60_000;    // 6 hours
const LONG_GAP_CAP_MS = 60 * 60_000; // ±60 min cap for long gaps

// Compute the absolute ± jitter window (in ms) for a given gap.
export function computeJitterWindowMs(
  gapMinutes: number,
  randFactor: number,
): number {
  const gapMs = Math.max(0, gapMinutes) * 60_000;
  let windowMs = Math.max(0, randFactor) * gapMs;

  // Long-gap cap: ≥6h gaps capped at ±60 min regardless of factor.
  if (gapMs >= LONG_GAP_MS) {
    windowMs = Math.min(windowMs, LONG_GAP_CAP_MS);
  }

  // Minimum-window floor: if total window <1 minute, enforce ±30s.
  if (2 * windowMs < 60_000) {
    windowMs = MIN_WINDOW_MS;
  }

  return windowMs;
}

// Pick a signed jitter offset within ±windowMs using crypto randomness.
export function pickJitterMs(windowMs: number): number {
  return (cryptoRand() * 2 - 1) * windowMs;
}
