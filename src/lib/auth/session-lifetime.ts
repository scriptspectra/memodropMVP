// Client-side "remember me" session lifetime enforcement.
//
// Supabase project-level refresh-token lifetime is global (~30 days). We layer
// a per-device max-age on top: when the user signs in WITHOUT "remember me",
// we record a shorter window (default 24h). On every app mount and at the
// scheduled expiry, we check the window and sign the user out if it elapsed.
//
// This is client enforcement — the server still owns real revocation via
// session-guard.ts. The point here is "don't keep me signed in on this
// device past N hours", which is exactly what remember-me means in practice.

import { supabase } from "@/integrations/supabase/client";

const STORAGE_KEY = "memodrop.session_lifetime";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const SHORT_SESSION_MS = 24 * HOUR;      // remember-me off
export const LONG_SESSION_MS = 30 * DAY;        // remember-me on

type LifetimeRecord = { startedAt: number; maxAgeMs: number };

function read(): LifetimeRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LifetimeRecord;
    if (typeof parsed.startedAt !== "number" || typeof parsed.maxAgeMs !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function recordSessionLifetime(remember: boolean) {
  if (typeof window === "undefined") return;
  const record: LifetimeRecord = {
    startedAt: Date.now(),
    maxAgeMs: remember ? LONG_SESSION_MS : SHORT_SESSION_MS,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

export function clearSessionLifetime() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(STORAGE_KEY);
}

/** Returns ms until expiry, or null if no record / already expired (caller signs out). */
export function msUntilExpiry(): number | null {
  const record = read();
  if (!record) return null;
  const remaining = record.startedAt + record.maxAgeMs - Date.now();
  return remaining;
}

/** Runs at app mount + on a timer. Signs out + redirects when expired. */
export async function enforceSessionLifetime(): Promise<void> {
  if (typeof window === "undefined") return;
  const { data } = await supabase.auth.getSession();
  if (!data.session) {
    // Not signed in — drop any stale record.
    clearSessionLifetime();
    return;
  }
  const remaining = msUntilExpiry();
  if (remaining === null) return; // no record (e.g. older session) — don't force out
  if (remaining <= 0) {
    clearSessionLifetime();
    await supabase.auth.signOut();
    window.location.replace("/auth?reason=session_expired");
  }
}
