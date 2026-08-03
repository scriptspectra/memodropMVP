// Orchestrates a study-set creation end-to-end:
//   0. Deduplication via content_hash.
//      - Same flashcard count as cached → clone cards/quizzes verbatim (no AI).
//      - Different count → reuse cached transcript, re-run AI at new count.
//   1. Fetch + clean source (YouTube or PDF) into markdown.
//   2. Truncate to the user plan's max_words_to_ai (+ user-facing coverage hint).
//   3. Call the right Lovable AI role (youtube vs pdf).
//   4. Persist flashcards + quizzes.
//   5. Build the randomized delivery schedule (crypto-random jitter +
//      30s minimum window + 60min cap on ≥6h gaps).
//   6. Mark session ready.

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  generateFromPdfMarkdown,
  generateFromYoutubeTranscript,
} from "./ai/roles.server";
import { extractFromBytes, pdfCoverageHint, UNREADABLE_PDF_MSG } from "./ingest/pdf.server";
import {
  fetchYoutubeTranscript,
  truncateToWords,
} from "./ingest/youtube.server";
import {
  computeJitterWindowMs,
  pickJitterMs,
} from "./scheduling/jitter";
import { decryptMedia, sendText } from "./wasender.server";

export type PdfMediaInput = {
  messageId: string;
  mimetype: string;
  mediaKey: string;
  url: string;
  fileName: string | null;
  fileSha256: string | null;
  fileLength: number | string | null;
};

export type GenerateInput =
  | {
      kind: "youtube";
      url: string;
      // Optional prefetched payload (currently unused by the bot but kept for
      // symmetry with PDF — generator can skip the transcript API if both
      // markdown and hash are supplied).
      prefetchedMarkdown?: string;
      prefetchedTitle?: string | null;
      prefetchedHash?: string;
    }
  | {
      kind: "pdf";
      pdf: PdfMediaInput;
      // Bot can extract the PDF up-front (so it can show the dupe prompt with
      // the cached title). When present, the generator skips download+extract.
      prefetchedMarkdown?: string;
      prefetchedTitle?: string | null;
      prefetchedHash?: string;
      prefetchedPageCount?: number;
    };

const AI_FAIL_MSG =
  "Sorry, I had trouble processing your content. Please try sending it again.";

// Craft a short user-facing note when the AI returned fewer cards than the
// user asked for. Prefer the AI's own note; otherwise synthesize a plain one.
function buildShortfallNote(
  aiNote: unknown,
  actualCount: number,
  requestedCount: number,
): string | null {
  if (actualCount >= requestedCount) return null;
  const trimmed = typeof aiNote === "string" ? aiNote.trim() : "";
  if (trimmed) return trimmed;
  return `Heads up: your source only had enough distinct material for *${actualCount}* strong flashcards (you asked for ${requestedCount}). I kept quality high instead of padding with filler.`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Normalize a user-supplied recall keyword for indexed lookup. */
export function normalizeRecallName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim() || null;
}

function buildRecallFields(raw: string | null | undefined): {
  recall_name: string | null;
  recall_name_normalized: string | null;
} {
  const trimmed = raw ? String(raw).trim().slice(0, 60) : "";
  if (!trimmed) return { recall_name: null, recall_name_normalized: null };
  return {
    recall_name: trimmed,
    recall_name_normalized: normalizeRecallName(trimmed),
  };
}

// Derive a short, informative keyword from the content title (or filename).
// Ensures per-user uniqueness by appending a numerical suffix on collision.
const RECALL_STOPWORDS = new Set([
  "of", "the", "a", "an", "and", "or", "to", "for", "in", "on",
  "at", "is", "with", "from", "by", "into", "as", "be", "it",
]);

function titleCaseToken(t: string): string {
  if (!t) return t;
  if (/^\d+$/.test(t)) return t;
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

async function deriveRecallName(
  admin: SupabaseClient,
  userId: string,
  title: string | null | undefined,
): Promise<string> {
  const cleaned = String(title ?? "").replace(/\.[a-zA-Z0-9]{2,5}$/, "").trim();
  // Split on anything that isn't a letter or digit (drops punctuation + emoji).
  const rawTokens = cleaned
    .split(/[^\p{L}\p{N}]+/u)
    .map((t) => t.trim())
    .filter(Boolean);
  const meaningful = rawTokens.filter(
    (t) => t.length > 2 && !RECALL_STOPWORDS.has(t.toLowerCase()),
  );
  let picked = meaningful.slice(0, 2);
  if (picked.length === 0) picked = rawTokens.slice(0, 2);
  const base = (picked.map(titleCaseToken).join(" ") || "Study Set").slice(0, 40).trim();
  const baseNorm = normalizeRecallName(base) ?? "study set";
  const { data } = await admin
    .from("sessions")
    .select("recall_name_normalized")
    .eq("user_id", userId)
    .not("recall_name_normalized", "is", null)
    .like("recall_name_normalized", `${baseNorm}%`);
  const taken = new Set(
    (data ?? []).map((r: any) => r.recall_name_normalized as string),
  );
  if (!taken.has(baseNorm)) return base;
  for (let i = 2; i < 999; i++) {
    const candidate = `${base} ${i}`;
    const candNorm = normalizeRecallName(candidate)!;
    if (!taken.has(candNorm)) return candidate;
  }
  return `${base} ${Date.now()}`;
}

async function getUserPhone(
  admin: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("profiles")
    .select("whatsapp_number")
    .eq("id", userId)
    .maybeSingle();
  return (data?.whatsapp_number as string | null) ?? null;
}

async function notifyUser(
  sessionApiKey: string | null,
  phone: string | null,
  text: string,
) {
  if (!sessionApiKey || !phone) return;
  try {
    await sendText({ sessionApiKey, to: phone.replace(/\D/g, ""), text });
  } catch (err) {
    console.warn("[session-generator] notify failed", err);
  }
}

export type GenerateResult = {
  sessionId: string;
  flashcardsCreated: number;
  quizzesCreated: number;
  /** When the source was truncated by the plan limit, a short human-readable
   * coverage hint the bot can surface to the user. */
  truncatedHint: string | null;
  /** Structured coverage info for templated messages. */
  truncatedPercent: number | null;
  truncatedEndingQuote: string | null;
  /** When the AI returned fewer flashcards than requested (source didn't
   * have enough distinct teaching points), a short message to relay. */
  shortfallNote: string | null;
};

export async function generateSession(opts: {
  admin: SupabaseClient;
  userId: string;
  planId: string | null;
  waNumberId: string | null;
  sessionApiKey: string | null;
  input: GenerateInput;
  flashcardCount: number;
  timeGapMinutes: number;
  recallName?: string | null;
  startAtIso?: string | null;
}): Promise<GenerateResult> {
  const {
    admin,
    userId,
    planId,
    waNumberId,
    sessionApiKey,
    input,
    flashcardCount,
    timeGapMinutes,
    recallName,
    startAtIso,
  } = opts;

  // recallFields resolved in Phase C once we know the title.

  // --- Plan limits ----------------------------------------------------------
  let maxWords = 1500;
  let randFactor = 0.2;
  if (planId) {
    const { data: plan } = await admin
      .from("plans")
      .select("max_words_to_ai, time_gap_randomisation_factor")
      .eq("id", planId)
      .single();
    if (plan) {
      maxWords = plan.max_words_to_ai ?? maxWords;
      randFactor = Number(plan.time_gap_randomisation_factor ?? randFactor);
    }
  }

  // --- Phase A: source fetch + dedup hash -----------------------------------
  // For YouTube we hash the URL straight away. For PDF we have to download
  // + extract first (so identical PDFs hash the same even if the WhatsApp
  // messageId differs) — unless the bot already extracted it for us.
  let title: string | null = null;
  let fullMarkdown: string;
  let contentHash: string;
  let pdfPageCount: number | null = null;

  try {
    if (input.kind === "youtube") {
      const { youtubeDedupeKey } = await import("./ingest/youtube.server");
      contentHash =
        input.prefetchedHash ?? (await sha256Hex(youtubeDedupeKey(input.url)));
      if (input.prefetchedMarkdown) {
        fullMarkdown = input.prefetchedMarkdown;
        title = input.prefetchedTitle ?? null;
      } else {
        const tr = await fetchYoutubeTranscript(input.url);
        title = tr.title;
        fullMarkdown = tr.markdown;
      }
    } else {
      if (input.prefetchedMarkdown && input.prefetchedHash) {
        fullMarkdown = input.prefetchedMarkdown;
        title = input.prefetchedTitle ?? input.pdf.fileName ?? null;
        contentHash = input.prefetchedHash;
        pdfPageCount = input.prefetchedPageCount ?? null;
      } else {
        if (!sessionApiKey) throw new Error(UNREADABLE_PDF_MSG);
        const { publicUrl } = await decryptMedia({
          sessionApiKey,
          messageId: input.pdf.messageId,
          mediaKind: "documentMessage",
          media: {
            url: input.pdf.url,
            mediaKey: input.pdf.mediaKey,
            mimetype: input.pdf.mimetype,
            fileSha256: input.pdf.fileSha256,
            fileLength: input.pdf.fileLength,
            fileName: input.pdf.fileName,
          },
        });
        let bytes: Uint8Array;
        try {
          const res = await fetch(publicUrl);
          if (!res.ok) throw new Error("dl");
          bytes = new Uint8Array(await res.arrayBuffer());
        } catch {
          throw new Error(UNREADABLE_PDF_MSG);
        }
        const ex = await extractFromBytes(bytes, input.pdf.fileName ?? null);
        title = ex.title;
        fullMarkdown = ex.markdown;
        pdfPageCount = ex.pageCount;
        contentHash = await sha256Hex(`pdf:${ex.markdown}`);
      }
    }
  } catch (err: any) {
    const phone = await getUserPhone(admin, userId);
    await notifyUser(sessionApiKey, phone, String(err?.message ?? err));
    throw err;
  }

  // --- Phase B: dedup lookup -----------------------------------------------
  // Also pull the cached transcript + per-session settings so we can re-run
  // AI at a different count without hitting the source API again.
  const { data: existing } = await admin
    .from("sessions")
    .select(
      "id, transcript_full, transcript_truncated, word_count_full, word_count_sent_to_ai, word_count_limit, content_title, flashcard_count_requested",
    )
    .eq("user_id", userId)
    .eq("content_hash", contentHash)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const contentUrl = input.kind === "youtube" ? input.url : input.pdf.url;
  const contentFilename = input.kind === "pdf" ? input.pdf.fileName ?? null : null;

  if (existing?.id) {
    const existingCount = existing.flashcard_count_requested ?? null;
    // Same count → fast clone path (no AI, no upload counted).
    if (existingCount === flashcardCount) {
      const { data: existingCards } = await admin
        .from("flashcards")
        .select("id, index, title, content")
        .eq("session_id", existing.id)
        .order("index");
      if (existingCards && existingCards.length > 0) {
        try {
          return await scheduleFromExisting({
            admin,
            userId,
            existingSessionId: existing.id,
            contentHash,
            contentUrl,
            contentFilename,
            contentType: input.kind === "youtube" ? "youtube" : "pdf",
            title: title ?? existing.content_title ?? null,
            planId,
            waNumberId,
            flashcardCount,
            timeGapMinutes,
            randFactor,
            recallName,
            startAtIso: startAtIso ?? null,
          });

        } catch (err: any) {
          // Source was purged between the check and the clone — fall through
          // to a full generation instead of erroring out.
          if (String(err?.message) !== "DEDUPE_SOURCE_PURGED") throw err;
        }
      }
    }
    // Different count → reuse cached transcript if still present, else fall
    // through to a normal generation (which will re-fetch the source).
    const cachedTranscript =
      (existing.transcript_full as string | null) ??
      (existing.transcript_truncated as string | null);
    if (cachedTranscript && cachedTranscript.length > 0) {
      return await regenerateFromCachedTranscript({
        admin,
        userId,
        existingSessionId: existing.id,
        contentHash,
        contentUrl,
        contentFilename,
        contentType: input.kind === "youtube" ? "youtube" : "pdf",
        title: title ?? existing.content_title ?? null,
        planId,
        waNumberId,
        flashcardCount,
        timeGapMinutes,
        randFactor,
        maxWords,
        cachedMarkdown: cachedTranscript,
        cachedPageCount: pdfPageCount,
        sessionApiKey,
        recallName,
        startAtIso: startAtIso ?? null,
      });

    }
  }

  // --- Phase C: create new session row + run pipeline ----------------------
  const effectiveRecallName =
    recallName ?? (await deriveRecallName(admin, userId, title));
  const recallFields = buildRecallFields(effectiveRecallName);
  const { data: sessionRow, error: sessionErr } = await admin
    .from("sessions")
    .insert({
      user_id: userId,
      content_type: input.kind === "youtube" ? "youtube" : "pdf",
      content_url: contentUrl,
      content_filename: contentFilename,
      content_hash: contentHash,
      content_title: title,
      plan_at_creation: planId,
      flashcard_count_requested: flashcardCount,
      time_gap_selected_minutes: timeGapMinutes,
      time_gap_randomisation_factor: randFactor,
      status: "processing",
      ...recallFields,
    })
    .select("id")
    .single();
  if (sessionErr) throw sessionErr;
  const sessionId = sessionRow.id as string;

  try {
    const { truncated, wordCountUsed, wordCountTotal, coverageHint, coveragePercent, coverageEndingQuote } =
      truncateToWords(fullMarkdown, maxWords);

    await admin
      .from("sessions")
      .update({
        transcript_full: fullMarkdown,
        transcript_truncated: truncated,
        word_count_full: wordCountTotal,
        word_count_sent_to_ai: wordCountUsed,
        word_count_limit: maxWords,
      })
      .eq("id", sessionId);

    let truncatedHint: string | null = null;
    let truncatedPercent: number | null = null;
    let truncatedEndingQuote: string | null = null;
    if (wordCountTotal > maxWords) {
      console.log(
        JSON.stringify({
          evt: "transcript_truncated",
          session_id: sessionId,
          user_id: userId,
          plan_id: planId,
          content_type: input.kind,
          word_count_full: wordCountTotal,
          word_count_sent_to_ai: wordCountUsed,
          word_count_limit: maxWords,
        }),
      );
      truncatedPercent = coveragePercent;
      truncatedEndingQuote = coverageEndingQuote;
      if (input.kind === "pdf" && pdfPageCount) {
        const pdfHint = pdfCoverageHint(truncated, pdfPageCount);
        truncatedHint = pdfHint ?? coverageHint;
        if (pdfHint) truncatedEndingQuote = pdfHint;
      } else {
        truncatedHint = coverageHint;
      }
    }

    // --- AI generation (with internal one-shot retry; on second fail we
    // notify the user and mark the session failed). -----------------------
    let studySet;
    try {
      studySet =
        input.kind === "youtube"
          ? await generateFromYoutubeTranscript({
              transcript: truncated,
              topicHint: title ?? undefined,
              flashcardCount,
            })
          : await generateFromPdfMarkdown({
              markdown: truncated,
              topicHint: title ?? undefined,
              flashcardCount,
            });
    } catch (aiErr: any) {
      await admin
        .from("sessions")
        .update({
          status: "failed",
          failure_reason: `ai: ${String(aiErr?.message ?? aiErr).slice(0, 400)}`,
        })
        .eq("id", sessionId);
      const phone = await getUserPhone(admin, userId);
      await notifyUser(sessionApiKey, phone, AI_FAIL_MSG);
      throw aiErr;
    }

    const { cardCount, quizCount } = await persistStudySet(
      admin,
      sessionId,
      studySet,
      flashcardCount,
    );

    await buildAndInsertSchedule({
      admin,
      sessionId,
      waNumberId,
      timeGapMinutes,
      randFactor,
      startAtIso: startAtIso ?? null,
    });


    await admin
      .from("sessions")
      .update({ status: "active" })
      .eq("id", sessionId);

    const shortfallNote = buildShortfallNote(
      (studySet as any).shortfall_note,
      cardCount,
      flashcardCount,
    );

    return {
      sessionId,
      flashcardsCreated: cardCount,
      quizzesCreated: quizCount,
      truncatedHint,
      truncatedPercent,
      truncatedEndingQuote,
      shortfallNote,
    };
  } catch (err: any) {
    await admin
      .from("sessions")
      .update({
        status: "failed",
        failure_reason: String(err?.message ?? err).slice(0, 500),
      })
      .eq("id", sessionId);
    throw err;
  }
}

// Persist flashcards + quizzes for a given session. Returns counts after
// re-reading the rows back (so the caller knows what actually landed).
async function persistStudySet(
  admin: SupabaseClient,
  sessionId: string,
  studySet: { flashcards: any[]; quizzes: any[] },
  flashcardCount: number,
): Promise<{ cardCount: number; quizCount: number }> {
  const cards = studySet.flashcards.slice(0, flashcardCount);
  const flashRows = cards.map((c, i) => ({
    session_id: sessionId,
    index: i,
    title: c.front.slice(0, 120),
    content: `**${c.front}**\n\n${c.back}`,
  }));
  if (flashRows.length) {
    const { error } = await admin.from("flashcards").insert(flashRows);
    if (error) throw error;
  }

  const quizRows = studySet.quizzes.map((q, i) => ({
    session_id: sessionId,
    index: i,
    question: q.question,
    options: q.choices,
    correct_index: q.answer_index,
    explanation: q.explanation,
  }));
  if (quizRows.length) {
    const { error } = await admin.from("quizzes").insert(quizRows);
    if (error) throw error;
  }

  const [{ data: insertedCards }, { data: insertedQuizzes }] = await Promise.all([
    admin.from("flashcards").select("id").eq("session_id", sessionId),
    admin.from("quizzes").select("id").eq("session_id", sessionId),
  ]);
  return {
    cardCount: insertedCards?.length ?? 0,
    quizCount: insertedQuizzes?.length ?? 0,
  };
}

async function buildAndInsertSchedule(opts: {
  admin: SupabaseClient;
  sessionId: string;
  waNumberId: string | null;
  timeGapMinutes: number;
  randFactor: number;
  startAtIso?: string | null;
}) {
  const { admin, sessionId, waNumberId, timeGapMinutes, randFactor, startAtIso } = opts;
  const { data: insertedCards } = await admin
    .from("flashcards")
    .select("id, index")
    .eq("session_id", sessionId)
    .order("index");
  const { data: insertedQuizzes } = await admin
    .from("quizzes")
    .select("id, index")
    .eq("session_id", sessionId)
    .order("index");

  const schedule = buildSchedule({
    sessionId,
    waNumberId,
    cards: (insertedCards ?? []).map((c: any) => c.id as string),
    quizzes: (insertedQuizzes ?? []).map((q: any) => q.id as string),
    timeGapMinutes,
    randFactor,
    startAtIso: startAtIso ?? null,
  });
  if (schedule.length) {
    const { error } = await admin.from("delivery_schedule").insert(schedule);
    if (error) throw error;
  }
}


// Clone an existing study set into a brand-new session row + delivery
// schedule. Used when the dedupe hit has the SAME flashcard count as the
// new request → no AI call needed.
async function scheduleFromExisting(opts: {
  admin: SupabaseClient;
  userId: string;
  existingSessionId: string;
  contentHash: string;
  contentUrl: string;
  contentFilename: string | null;
  contentType: "youtube" | "pdf";
  title: string | null;
  planId: string | null;
  waNumberId: string | null;
  flashcardCount: number;
  timeGapMinutes: number;
  randFactor: number;
  recallName?: string | null;
  startAtIso?: string | null;
}): Promise<GenerateResult> {
  const {
    admin,
    userId,
    existingSessionId,
    contentHash,
    contentUrl,
    contentFilename,
    contentType,
    title,
    planId,
    waNumberId,
    flashcardCount,
    timeGapMinutes,
    randFactor,
    recallName,
    startAtIso,
  } = opts;


  const { data: srcCardsRaw } = await admin
    .from("flashcards")
    .select("index, title, content")
    .eq("session_id", existingSessionId)
    .order("index");
  const { data: srcQuizzesRaw } = await admin
    .from("quizzes")
    .select("index, question, options, correct_index, explanation")
    .eq("session_id", existingSessionId)
    .order("index");

  const srcCards = srcCardsRaw ?? [];
  const srcQuizzes = srcQuizzesRaw ?? [];

  // Defensive: source cards may have been Stage-B purged between the Phase B
  // check and now. Fail loudly rather than clone an empty session — the
  // caller catches this and rebuilds via the normal generation path.
  if (srcCards.length === 0) {
    throw new Error("DEDUPE_SOURCE_PURGED");
  }

  // Inherit the recall keyword from the source when the caller didn't
  // supply a fresh one, so the clone stays findable by name.
  let effectiveRecall = recallName ?? null;
  if (effectiveRecall === null) {
    const { data: srcMeta } = await admin
      .from("sessions")
      .select("recall_name")
      .eq("id", existingSessionId)
      .maybeSingle();
    effectiveRecall = (srcMeta as any)?.recall_name ?? null;
  }
  if (effectiveRecall === null) {
    effectiveRecall = await deriveRecallName(admin, userId, title);
  }
  const recallFields = buildRecallFields(effectiveRecall);

  const { data: newSession, error: insErr } = await admin
    .from("sessions")
    .insert({
      user_id: userId,
      content_type: contentType,
      content_url: contentUrl,
      content_filename: contentFilename,
      content_hash: contentHash,
      content_title: title,
      plan_at_creation: planId,
      flashcard_count_requested: flashcardCount,
      time_gap_selected_minutes: timeGapMinutes,
      time_gap_randomisation_factor: randFactor,
      status: "processing",
      failure_reason: `deduped_from:${existingSessionId}`,
      ...recallFields,
    })
    .select("id")
    .single();
  if (insErr) throw insErr;
  const newSessionId = (newSession as any).id as string;

  if (srcCards.length) {
    const { error } = await admin.from("flashcards").insert(
      srcCards.map((c, i) => ({
        session_id: newSessionId,
        index: i,
        title: c.title,
        content: c.content,
      })),
    );
    if (error) throw error;
  }
  if (srcQuizzes.length) {
    const { error } = await admin.from("quizzes").insert(
      srcQuizzes.map((q, i) => ({
        session_id: newSessionId,
        index: i,
        question: q.question,
        options: q.options,
        correct_index: q.correct_index,
        explanation: q.explanation,
      })),
    );
    if (error) throw error;
  }

  await buildAndInsertSchedule({
    admin,
    sessionId: newSessionId,
    waNumberId,
    timeGapMinutes,
    randFactor,
    startAtIso: startAtIso ?? null,
  });


  await admin
    .from("sessions")
    .update({ status: "active" })
    .eq("id", newSessionId);

  return {
    sessionId: newSessionId,
    flashcardsCreated: srcCards.length,
    quizzesCreated: srcQuizzes.length,
    truncatedHint: null,
    truncatedPercent: null,
    truncatedEndingQuote: null,
    shortfallNote: null,
  };
}

// Dedupe-with-different-count path: reuse the cached transcript (so we don't
// hit the source API again, and don't count an upload) but re-run AI so the
// new cards are actually tuned to the new flashcard count.
async function regenerateFromCachedTranscript(opts: {
  admin: SupabaseClient;
  userId: string;
  existingSessionId: string;
  contentHash: string;
  contentUrl: string;
  contentFilename: string | null;
  contentType: "youtube" | "pdf";
  title: string | null;
  planId: string | null;
  waNumberId: string | null;
  flashcardCount: number;
  timeGapMinutes: number;
  randFactor: number;
  maxWords: number;
  cachedMarkdown: string;
  cachedPageCount: number | null;
  sessionApiKey: string | null;
  recallName?: string | null;
  startAtIso?: string | null;
}): Promise<GenerateResult> {
  const {
    admin,
    userId,
    existingSessionId,
    contentHash,
    contentUrl,
    contentFilename,
    contentType,
    title,
    planId,
    waNumberId,
    flashcardCount,
    timeGapMinutes,
    randFactor,
    maxWords,
    cachedMarkdown,
    cachedPageCount,
    sessionApiKey,
    recallName,
    startAtIso,
  } = opts;


  let effectiveRecall = recallName ?? null;
  if (effectiveRecall === null) {
    const { data: srcMeta } = await admin
      .from("sessions")
      .select("recall_name")
      .eq("id", existingSessionId)
      .maybeSingle();
    effectiveRecall = (srcMeta as any)?.recall_name ?? null;
  }
  if (effectiveRecall === null) {
    effectiveRecall = await deriveRecallName(admin, userId, title);
  }
  const recallFields = buildRecallFields(effectiveRecall);

  const { data: newSession, error: insErr } = await admin
    .from("sessions")
    .insert({
      user_id: userId,
      content_type: contentType,
      content_url: contentUrl,
      content_filename: contentFilename,
      content_hash: contentHash,
      content_title: title,
      plan_at_creation: planId,
      flashcard_count_requested: flashcardCount,
      time_gap_selected_minutes: timeGapMinutes,
      time_gap_randomisation_factor: randFactor,
      status: "processing",
      failure_reason: `regen_from_cache:${existingSessionId}`,
      ...recallFields,
    })
    .select("id")
    .single();
  if (insErr) throw insErr;
  const sessionId = (newSession as any).id as string;

  try {
    const { truncated, wordCountUsed, wordCountTotal, coverageHint, coveragePercent, coverageEndingQuote } =
      truncateToWords(cachedMarkdown, maxWords);

    await admin
      .from("sessions")
      .update({
        transcript_full: cachedMarkdown,
        transcript_truncated: truncated,
        word_count_full: wordCountTotal,
        word_count_sent_to_ai: wordCountUsed,
        word_count_limit: maxWords,
      })
      .eq("id", sessionId);

    let truncatedHint: string | null = null;
    let truncatedPercent: number | null = null;
    let truncatedEndingQuote: string | null = null;
    if (wordCountTotal > maxWords) {
      truncatedPercent = coveragePercent;
      truncatedEndingQuote = coverageEndingQuote;
      if (contentType === "pdf" && cachedPageCount) {
        const pdfHint = pdfCoverageHint(truncated, cachedPageCount);
        truncatedHint = pdfHint ?? coverageHint;
        if (pdfHint) truncatedEndingQuote = pdfHint;
      } else {
        truncatedHint = coverageHint;
      }
    }

    let studySet;
    try {
      studySet =
        contentType === "youtube"
          ? await generateFromYoutubeTranscript({
              transcript: truncated,
              topicHint: title ?? undefined,
              flashcardCount,
            })
          : await generateFromPdfMarkdown({
              markdown: truncated,
              topicHint: title ?? undefined,
              flashcardCount,
            });
    } catch (aiErr: any) {
      await admin
        .from("sessions")
        .update({
          status: "failed",
          failure_reason: `ai: ${String(aiErr?.message ?? aiErr).slice(0, 400)}`,
        })
        .eq("id", sessionId);
      const phone = await getUserPhone(admin, userId);
      await notifyUser(sessionApiKey, phone, AI_FAIL_MSG);
      throw aiErr;
    }

    const { cardCount, quizCount } = await persistStudySet(
      admin,
      sessionId,
      studySet,
      flashcardCount,
    );

    await buildAndInsertSchedule({
      admin,
      sessionId,
      waNumberId,
      timeGapMinutes,
      randFactor,
      startAtIso: startAtIso ?? null,
    });


    await admin
      .from("sessions")
      .update({ status: "active" })
      .eq("id", sessionId);

    return {
      sessionId,
      flashcardsCreated: cardCount,
      quizzesCreated: quizCount,
      truncatedHint,
      truncatedPercent,
      truncatedEndingQuote,
      shortfallNote: buildShortfallNote(
        (studySet as any).shortfall_note,
        cardCount,
        flashcardCount,
      ),
    };
  } catch (err: any) {
    await admin
      .from("sessions")
      .update({
        status: "failed",
        failure_reason: `regen_from_cache:${existingSessionId} | ${String(err?.message ?? err).slice(0, 400)}`,
      })
      .eq("id", sessionId);
    throw err;
  }
}

// Interleave cards + quizzes (quiz every N cards) and assign crypto-random
// jittered timestamps using the shared jitter helpers.
function buildSchedule(opts: {
  sessionId: string;
  waNumberId: string | null;
  cards: string[];
  quizzes: string[];
  timeGapMinutes: number;
  randFactor: number;
  startAtIso?: string | null;
}) {
  const { sessionId, waNumberId, cards, quizzes, timeGapMinutes, randFactor, startAtIso } = opts;
  const gapMs = timeGapMinutes * 60_000;
  const windowMs = computeJitterWindowMs(timeGapMinutes, randFactor);


  const sequence: Array<{ type: "flashcard" | "quiz"; id: string }> = [];
  const cardCount = cards.length;
  const quizCount = quizzes.length;
  // Pairing — two flashcards then one quiz that covers both.
  // Defensive: if quiz count diverges from ceil(cards/2), schedule what we have
  // and append any leftovers at the end.
  let cardCursor = 0;
  for (let q = 0; q < quizCount; q++) {
    if (cardCursor < cardCount) sequence.push({ type: "flashcard", id: cards[cardCursor++] });
    if (cardCursor < cardCount) sequence.push({ type: "flashcard", id: cards[cardCursor++] });
    sequence.push({ type: "quiz", id: quizzes[q] });
  }
  for (; cardCursor < cardCount; cardCursor++) {
    sequence.push({ type: "flashcard", id: cards[cardCursor] });
  }

  // Anchor first item: user-specified startAtIso (paid-plan scheduling)
  // or 1 minute from now. Enforce a floor of now + 60s regardless.
  const nowMs = Date.now();
  const requestedStart = startAtIso ? new Date(startAtIso).getTime() : nowMs + 60_000;
  const startsAt = Math.max(nowMs + 60_000, requestedStart);
  let cursor = startsAt;
  let lastActual = startsAt - gapMs;

  const rows: any[] = [];

  for (const item of sequence) {
    const base = new Date(cursor);
    const jitter = pickJitterMs(windowMs);
    const minActual = Math.max(Date.now(), lastActual + Math.floor(0.2 * gapMs));
    const actualMs = Math.max(minActual, cursor + jitter);
    lastActual = actualMs;
    rows.push({
      session_id: sessionId,
      item_type: item.type,
      item_id: item.id,
      base_scheduled_at: base.toISOString(),
      actual_scheduled_at: new Date(actualMs).toISOString(),
      wa_number_id: waNumberId,
      status: "pending",
    });
    cursor += gapMs;
  }
  return rows;
}

// Restart a previously-named study set at a new time-gap. Clones the source
// session's cards + quizzes into a fresh session row (no AI call, no upload
// counted) and inherits its recall keyword so the name keeps working
// against the newest clone. Throws DEDUPE_SOURCE_PURGED if the source has
// been Stage-B purged.
export async function restartRecallSession(opts: {
  admin: SupabaseClient;
  userId: string;
  sourceSessionId: string;
  timeGapMinutes: number;
  planId: string | null;
  waNumberId: string | null;
  startAtIso?: string | null;
}): Promise<GenerateResult> {
  const { admin, userId, sourceSessionId, timeGapMinutes, planId, waNumberId, startAtIso } = opts;


  const { data: src } = await admin
    .from("sessions")
    .select(
      "id, content_type, content_url, content_filename, content_hash, content_title, flashcard_count_requested, time_gap_randomisation_factor, recall_name",
    )
    .eq("id", sourceSessionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!src) throw new Error("RECALL_SOURCE_NOT_FOUND");

  const contentType = (src.content_type as string) === "youtube" ? "youtube" : "pdf";
  const randFactor = Number(src.time_gap_randomisation_factor ?? 0.2);

  return await scheduleFromExisting({
    admin,
    userId,
    existingSessionId: src.id as string,
    contentHash: (src.content_hash as string | null) ?? "",
    contentUrl: (src.content_url as string | null) ?? "",
    contentFilename: (src.content_filename as string | null) ?? null,
    contentType,
    title: (src.content_title as string | null) ?? null,
    planId,
    waNumberId,
    flashcardCount: (src.flashcard_count_requested as number | null) ?? 0,
    timeGapMinutes,
    randFactor,
    recallName: (src.recall_name as string | null) ?? null,
    startAtIso: startAtIso ?? null,

  });
}
