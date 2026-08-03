// Server-only helper to build a recap PDF (flashcards + quizzes) for a session.
// Uses jsPDF (pure ESM, Worker-safe). pdf-lib was rejected because its
// pinned tslib build is invalid ESM and crashes the Cloudflare Worker
// runtime with `Cannot destructure property '__extends' of __toESM(...).default`.

import { jsPDF } from "jspdf";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

// ---------- Layout (pt, A4) ----------
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 50;
const FOOTER_H = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

// Brand colors (0-255)
const ORANGE: [number, number, number] = [245, 115, 33];
const PINK: [number, number, number] = [245, 0, 82];
const DARK: [number, number, number] = [38, 38, 46];
const MUTED: [number, number, number] = [115, 115, 122];
const LINE: [number, number, number] = [217, 217, 222];
const CARD_BG: [number, number, number] = [247, 247, 250];

type SessionMeta = {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  generatedOn: string;
};
type Item =
  | { type: "flashcard"; front: string; back: string }
  | { type: "quiz"; question: string; options: string[]; answer: string };

function sanitizeForPdf(input: string | null | undefined): string {
  if (!input) return "";
  let s = String(input);
  // Strip fenced code blocks markers (keep inner text)
  s = s.replace(/```[a-zA-Z0-9]*\n?/g, "").replace(/```/g, "");
  // Inline code backticks
  s = s.replace(/`+/g, "");
  // Bold/italic markers: ** __ then paired single * _
  s = s.replace(/\*\*(.+?)\*\*/g, "$1");
  s = s.replace(/__(.+?)__/g, "$1");
  s = s.replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,!?;:]|$)/g, "$1$2");
  // Leading list markers
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, "-  ");
  s = s.replace(/^[ \t]*(\d+)\.[ \t]+/gm, "$1. ");
  // Headings
  s = s.replace(/^#{1,6}[ \t]+/gm, "");
  // Unicode normalization to Latin-1-safe characters
  s = s
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2022\u25E6\u2043]/g, "-");
  // Drop remaining non-Latin-1 codepoints (emojis, CJK, etc.) that jsPDF's
  // built-in helvetica can't encode and would render as garbage.
  s = s.replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "");
  // Collapse excessive blank lines and trim line ends
  s = s
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s;
}

function wrap(doc: jsPDF, text: string, maxWidth: number): string[] {
  const clean = sanitizeForPdf(text);
  const out: string[] = [];
  for (const para of clean.split("\n")) {
    if (para === "") {
      out.push("");
      continue;
    }
    const lines = doc.splitTextToSize(para, maxWidth);
    if (Array.isArray(lines)) out.push(...lines);
    else out.push(String(lines));
  }
  return out.length ? out : [""];
}

function drawHeader(doc: jsPDF, session: SessionMeta) {
  const topY = MARGIN;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...ORANGE);
  doc.text("Memodrop", MARGIN, topY + 4);
  const wordW = doc.getTextWidth("Memodrop");
  doc.setTextColor(...PINK);
  doc.text(".io", MARGIN + wordW, topY + 4);

  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  const titleW = doc.getTextWidth(session.title);
  doc.text(session.title, PAGE_W - MARGIN - titleW, topY + 1);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  const dateW = doc.getTextWidth(session.date);
  doc.text(session.date, PAGE_W - MARGIN - dateW, topY + 16);

  doc.setDrawColor(...LINE);
  doc.setLineWidth(1);
  doc.line(MARGIN, topY + 30, PAGE_W - MARGIN, topY + 30);
  return topY + 50; // cursor y for content
}

function drawFooter(doc: jsPDF, session: SessionMeta, pageNum: number, total: number) {
  const y = PAGE_H - FOOTER_H;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(1);
  doc.line(MARGIN, y, PAGE_W - MARGIN, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(`Scheduled: ${session.startTime} - ${session.endTime}`, MARGIN, y + 14);

  doc.setFont("helvetica", "bold");
  doc.setTextColor(...DARK);
  const label = `Page ${pageNum} of ${total}`;
  const lw = doc.getTextWidth(label);
  doc.text(label, (PAGE_W - lw) / 2, y + 14);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(...MUTED);
  const gen = `Generated ${session.generatedOn}`;
  const gw = doc.getTextWidth(gen);
  doc.text(gen, PAGE_W - MARGIN - gw, y + 14);
}

function drawCard(
  doc: jsPDF,
  item: Item,
  y: number,
  index: number,
): { newY: number; cardHeight: number } {
  const padding = 14;
  const innerW = CONTENT_W - padding * 2;
  const label = item.type === "flashcard" ? `#${index} - FLASHCARD` : `#${index} - QUIZ`;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  const primaryText =
    item.type === "flashcard" ? item.front : item.question;
  const primaryLines = wrap(doc, primaryText, innerW);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  let secondaryLines: string[] = [];
  let optionsLines: string[] = [];
  if (item.type === "flashcard") {
    secondaryLines = wrap(doc, item.back, innerW);
  } else {
    optionsLines = (item.options ?? []).flatMap((o, i) =>
      wrap(doc, `${String.fromCharCode(65 + i)}. ${o}`, innerW),
    );
    // Answer renders in bold; measure with bold so wrap matches the rendered width.
    doc.setFont("helvetica", "bold");
    secondaryLines = wrap(doc, `Answer: ${item.answer}`, innerW);
    doc.setFont("helvetica", "normal");
  }

  const SEP_GAP = 18; // total vertical gap reserved for the separator block
  const cardHeight =
    padding +
    12 + // label
    primaryLines.length * 14 +
    SEP_GAP +
    optionsLines.length * 14 +
    (optionsLines.length ? 6 : 0) +
    secondaryLines.length * 13 +
    padding;

  // Card background
  doc.setFillColor(...CARD_BG);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(1);
  doc.roundedRect(MARGIN, y, CONTENT_W, cardHeight, 4, 4, "FD");

  let cy = y + padding + 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...ORANGE);
  doc.text(label, MARGIN + padding, cy);
  cy += 12;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...DARK);
  for (const line of primaryLines) {
    doc.text(line, MARGIN + padding, cy);
    cy += 14;
  }

  // Separator: place line centered in the SEP_GAP block so it sits midway
  // between the primary text and the next content row.
  const sepCenter = cy + SEP_GAP / 2 - 6;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.5);
  doc.line(MARGIN + padding, sepCenter, MARGIN + CONTENT_W - padding, sepCenter);
  cy += SEP_GAP;

  if (optionsLines.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    for (const line of optionsLines) {
      doc.text(line, MARGIN + padding, cy);
      cy += 14;
    }
    cy += 6;
  }

  doc.setFont("helvetica", item.type === "quiz" ? "bold" : "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  for (const line of secondaryLines) {
    doc.text(line, MARGIN + padding, cy);
    cy += 13;
  }

  return { newY: y + cardHeight + 14, cardHeight };
}

function buildPdfBytes(session: SessionMeta, items: Item[]): Uint8Array {
  const doc = new jsPDF({ unit: "pt", format: "a4" });

  // First pass: render with placeholder footer (we'll know total pages after).
  let cursorY = drawHeader(doc, session);
  let pageNum = 1;
  const contentTop = cursorY;
  const contentBottom = PAGE_H - FOOTER_H - 20;

  items.forEach((item, i) => {
    // Estimate card height with a dry-run using same logic.
    const padding = 14;
    const innerW = CONTENT_W - padding * 2;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    const primaryLines = wrap(
      doc,
      item.type === "flashcard" ? item.front : item.question,
      innerW,
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const optionLineCount =
      item.type === "quiz"
        ? (item.options ?? []).reduce(
            (n, o, i) =>
              n + wrap(doc, `${String.fromCharCode(65 + i)}. ${o}`, innerW).length,
            0,
          )
        : 0;
    let secondaryLines: string[];
    if (item.type === "flashcard") {
      secondaryLines = wrap(doc, item.back, innerW);
    } else {
      doc.setFont("helvetica", "bold");
      secondaryLines = wrap(doc, `Answer: ${item.answer}`, innerW);
      doc.setFont("helvetica", "normal");
    }
    const estHeight =
      padding +
      12 +
      primaryLines.length * 14 +
      18 +
      optionLineCount * 14 +
      (optionLineCount ? 6 : 0) +
      secondaryLines.length * 13 +
      padding;

    if (cursorY + estHeight > contentBottom) {
      doc.addPage();
      pageNum++;
      cursorY = drawHeader(doc, session);
    }
    const { newY } = drawCard(doc, item, cursorY, i + 1);
    cursorY = newY;
  });

  const total = pageNum;
  // Stamp footers on every page now that we know the total.
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    drawFooter(doc, session, p, total);
  }

  const out = doc.output("arraybuffer");
  return new Uint8Array(out);
}

// ---------- Data fetch + upload ----------

function formatDate(d: Date) {
  return d.toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Colombo" });
}
function formatTime(d: Date) {
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Colombo" }) + " SLT";
}


export async function buildSessionPdfBytes(sessionId: string): Promise<{
  bytes: Uint8Array;
  userId: string;
  fileName: string;
}> {
  const { data: session, error: sErr } = await supabaseAdmin
    .from("sessions")
    .select("id, user_id, content_title, recall_name, created_at, completed_at")
    .eq("id", sessionId)
    .maybeSingle();
  if (sErr) throw new Error(sErr.message);
  if (!session) throw new Error("Session not found");

  const { data: cards } = await supabaseAdmin
    .from("flashcards")
    .select("id, title, content, index")
    .eq("session_id", sessionId);
  const { data: quizzes } = await supabaseAdmin
    .from("quizzes")
    .select("id, question, options, correct_index, index")
    .eq("session_id", sessionId);
  const { data: schedule } = await supabaseAdmin
    .from("delivery_schedule")
    .select("item_type, item_id, base_scheduled_at")
    .eq("session_id", sessionId)
    .order("base_scheduled_at", { ascending: true });

  const cardMap = new Map(
    (cards ?? []).map((c) => [c.id as string, c]),
  );
  const quizMap = new Map(
    (quizzes ?? []).map((q) => [q.id as string, q]),
  );

  const recallName = (session.recall_name as string | null) ?? null;
  const tag = recallName ? `${recallName} · ` : "";

  // Drive content from delivery_schedule so the PDF mirrors exactly what was
  // scheduled / sent on WhatsApp, in the same order.
  const items: Item[] = [];
  for (const row of schedule ?? []) {
    if (row.item_type === "flashcard") {
      const c = cardMap.get(row.item_id as string);
      if (!c) continue;
      const front =
        `${tag}${(c.title as string | null) || `Flashcard ${(c.index as number) + 1}`}`;
      items.push({ type: "flashcard", front, back: c.content as string });
    } else if (row.item_type === "quiz") {
      const q = quizMap.get(row.item_id as string);
      if (!q) continue;
      const opts = (q.options as unknown as string[] | null) ?? [];
      const ans = opts[(q.correct_index as number) ?? 0] ?? "";
      items.push({
        type: "quiz",
        question: `${tag}${q.question as string}`,
        options: opts,
        answer: ans,
      });
    }
  }

  const created = new Date(session.created_at as string);
  const completed = session.completed_at
    ? new Date(session.completed_at as string)
    : new Date();
  const baseTitle = (session.content_title as string | null) || "Memodrop Session";
  const meta: SessionMeta = {
    title: recallName ? `${recallName} — ${baseTitle}` : baseTitle,
    date: formatDate(created),
    startTime: formatTime(created),
    endTime: formatTime(completed),
    generatedOn: formatDate(new Date()),
  };

  const bytes = buildPdfBytes(meta, items);
  return {
    bytes,
    userId: session.user_id as string,
    fileName: `memodrop-session-${session.id}.pdf`,
  };
}

export async function ensureSessionPdfUploaded(sessionId: string): Promise<{
  storagePath: string;
  fileName: string;
}> {
  const { bytes, userId, fileName } = await buildSessionPdfBytes(sessionId);
  const storagePath = `${userId}/${sessionId}.pdf`;
  const { error } = await supabaseAdmin.storage
    .from("session-pdfs")
    .upload(storagePath, bytes, {
      contentType: "application/pdf",
      upsert: true,
    });
  if (error) throw new Error(error.message);
  return { storagePath, fileName };
}
