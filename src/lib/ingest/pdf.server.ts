// PDF text extractor (Worker-compatible via `unpdf`).
// All failure modes are translated into user-friendly Error messages that
// the session generator forwards to the user over WhatsApp verbatim.

import { extractText, getDocumentProxy } from "unpdf";

import { cleanPdfPages } from "./pdf-clean";

export type PdfExtraction = {
  title: string | null;
  markdown: string;
  wordCount: number;
  pageCount: number;
};

export const SCANNED_PDF_MSG =
  "This looks like a scanned PDF. OCR support is coming soon — please try a text-based PDF for now.";
export const UNREADABLE_PDF_MSG =
  "This PDF couldn't be read. Please try an unlocked or different PDF.";

export async function fetchAndExtractPdf(
  url: string,
  fallbackTitle?: string | null,
): Promise<PdfExtraction> {
  let bytes: Uint8Array;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`status ${res.status}`);
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new Error(UNREADABLE_PDF_MSG);
  }
  return extractFromBytes(bytes, fallbackTitle ?? null);
}

export async function extractFromBytes(
  bytes: Uint8Array,
  fallbackTitle: string | null,
): Promise<PdfExtraction> {
  try {
    const pdf = await getDocumentProxy(bytes);
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const pages = Array.isArray(text) ? text : [text];
    const rawPages = pages.map((p) => (p ?? "").trim());

    // Scanned-PDF detection uses raw extracted text so the heuristic is
    // unaffected by downstream cleaning. OCR remains "coming soon".
    const totalChars = rawPages.reduce((n, p) => n + p.length, 0);
    const avgPerPage = totalPages > 0 ? totalChars / totalPages : 0;
    if (totalPages > 0 && avgPerPage < 100) {
      throw new Error(SCANNED_PDF_MSG);
    }

    // Post-extraction cleaning: headers/footers, page numbers, hyphenation,
    // soft line-wraps, whitespace, and paragraph chunking.
    const cleanedPages = cleanPdfPages(rawPages);

    const title =
      fallbackTitle?.trim() ||
      `PDF (${totalPages} page${totalPages === 1 ? "" : "s"})`;
    const body = cleanedPages
      .map((p, i) => ({ p: p.trim(), i }))
      .filter(({ p }) => p.length > 0)
      .map(({ p, i }) => `\n\n## Page ${i + 1}\n\n${p}`)
      .join("");
    const markdown = `# ${title}\n${body}`.trim();
    const wordCount = markdown.split(/\s+/).filter(Boolean).length;

    return { title, markdown, wordCount, pageCount: totalPages };
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg === SCANNED_PDF_MSG || msg === UNREADABLE_PDF_MSG) throw err;
    throw new Error(UNREADABLE_PDF_MSG);
  }
}

/**
 * Derive a human-readable "up to page N of M" hint from a possibly-truncated
 * PDF markdown. Returns null when the markdown isn't a PDF extraction (no
 * `## Page N` markers) or when nothing was actually truncated.
 */
export function pdfCoverageHint(
  truncatedMarkdown: string,
  totalPages: number,
): string | null {
  if (!totalPages || totalPages <= 0) return null;
  const matches = Array.from(truncatedMarkdown.matchAll(/^##\s+Page\s+(\d+)/gm));
  if (matches.length === 0) return null;
  const lastPage = Number(matches[matches.length - 1][1]);
  if (!Number.isFinite(lastPage) || lastPage >= totalPages) return null;
  return `up to page ${lastPage} of ${totalPages}`;
}
