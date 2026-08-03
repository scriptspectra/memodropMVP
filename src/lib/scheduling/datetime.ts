// Sri Lanka (Asia/Colombo, UTC+05:30) date/time helpers for the WhatsApp
// scheduling flow. Parses natural-language user input ("tomorrow 8am",
// "in 3 hours", "2026-07-20 19:30") into a UTC Date, and formats a UTC
// Date back into a Colombo wall-clock string.

import * as chrono from "chrono-node";

// Sri Lanka is +05:30, no DST.
const SL_OFFSET_MINUTES = 5 * 60 + 30;
const SL_OFFSET_MS = SL_OFFSET_MINUTES * 60_000;

// Returns a Date whose UTC fields equal Colombo wall-clock fields of `now`.
// Used as the reference point so chrono's relative parsing ("tomorrow",
// "tonight") anchors on Colombo time instead of the server's UTC clock.
function colomboReference(now: Date): Date {
  return new Date(now.getTime() + SL_OFFSET_MS);
}

export type ParseResult =
  | { ok: true; date: Date }
  | { ok: false; reason: "unparseable" | "past" | "too_far" };

const MAX_LEAD_MS = 30 * 24 * 60 * 60_000; // 30 days
const MIN_LEAD_MS = 2 * 60_000;             // 2 minutes

export function parseSriLankaDateTime(
  text: string,
  now: Date = new Date(),
): ParseResult {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { ok: false, reason: "unparseable" };

  const ref = colomboReference(now);
  const results = chrono.parse(trimmed, ref, { forwardDate: true });
  if (!results.length) return { ok: false, reason: "unparseable" };

  const first = results[0];
  const start = first.start;

  // If the parsed result carries its own timezone offset, honour it directly.
  // Otherwise treat the components as Colombo wall time.
  let utc: Date;
  if (start.isCertain("timezoneOffset")) {
    utc = start.date();
  } else {
    const y = start.get("year") ?? ref.getUTCFullYear();
    const mo = (start.get("month") ?? ref.getUTCMonth() + 1) - 1;
    const d = start.get("day") ?? ref.getUTCDate();
    const h = start.isCertain("hour") ? (start.get("hour") ?? 0) : 9;
    const mi = start.isCertain("minute") ? (start.get("minute") ?? 0) : 0;
    // Build the Colombo wall clock, then subtract offset to get UTC.
    const wallMs = Date.UTC(y, mo, d, h, mi, 0, 0);
    utc = new Date(wallMs - SL_OFFSET_MS);
  }


  const lead = utc.getTime() - now.getTime();
  if (lead < MIN_LEAD_MS) return { ok: false, reason: "past" };
  if (lead > MAX_LEAD_MS) return { ok: false, reason: "too_far" };
  return { ok: true, date: utc };
}

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatSriLankaDateTime(date: Date): string {
  return `${formatter.format(date)} (SL time)`;
}

// Human-readable span like "2h 30m" or "45 min" or "1 day".
export function formatSpan(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  if (m < 60) return `${m} min`;
  const days = Math.floor(m / (60 * 24));
  const hours = Math.floor((m % (60 * 24)) / 60);
  const mins = m % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (mins > 0 && days === 0) parts.push(`${mins}m`);
  return parts.join(" ");
}

// Total delivery span in minutes for a given card count + gap.
// Matches buildSchedule's sequence: cards + ceil(cards/2) quizzes.
export function estimateSessionSpanMinutes(
  flashcardCount: number,
  timeGapMinutes: number,
): number {
  const quizzes = Math.ceil(flashcardCount / 2);
  const sequenceLen = flashcardCount + quizzes;
  return Math.max(0, sequenceLen - 1) * timeGapMinutes;
}
