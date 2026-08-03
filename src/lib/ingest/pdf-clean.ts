// Pure, Worker-safe post-extraction cleaning for text-based PDFs.
// Operates on the per-page string array returned by `unpdf` and produces
// a cleaned per-page string array ready for markdown assembly.

const HEADER_FOOTER_CANDIDATES = 3; // first/last N non-empty lines per page
const HEADER_FOOTER_RATIO = 0.5; // appear on ≥50% of pages → treat as h/f
const HEADER_FOOTER_MIN_PAGES = 2;
const PARAGRAPH_MAX_WORDS = 200;

const PAGE_NUMBER_RE = /^\s*(page\s+)?\d+(\s*\/\s*\d+)?\s*$/i;
const ROMAN_RE = /^[ivxlcdm]+$/i;
const LIST_MARKER_RE = /^(\s*)([-*•]|\d+[.)])\s+/;

function normalizeLine(line: string): string {
  return line.replace(/\t/g, " ").replace(/[ ]{3,}/g, " ").replace(/[ \t]+$/g, "");
}

function normalizePerPage(pages: string[]): string[] {
  return pages.map((p) =>
    (p ?? "")
      .split("\n")
      .map(normalizeLine)
      .join("\n"),
  );
}

function fingerprint(line: string): string {
  return line
    .toLowerCase()
    .replace(/\d+/g, "")
    .replace(/[^\p{L}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isPageNumberLike(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  return PAGE_NUMBER_RE.test(t) || ROMAN_RE.test(t);
}

function removeHeadersFooters(pages: string[]): string[] {
  if (pages.length < HEADER_FOOTER_MIN_PAGES) {
    // Even with 1 page, strip obvious page-number lines at top/bottom.
    return pages.map((p) => stripPageNumberEdges(p));
  }

  // Count fingerprints appearing in the candidate header/footer band of each page.
  const counts = new Map<string, number>();
  const pageLines = pages.map((p) => p.split("\n"));
  const bands: Array<{ topFps: Set<string>; botFps: Set<string> }> = [];

  for (const lines of pageLines) {
    const nonEmptyIdx = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.trim().length > 0);
    const top = nonEmptyIdx.slice(0, HEADER_FOOTER_CANDIDATES);
    const bot = nonEmptyIdx.slice(-HEADER_FOOTER_CANDIDATES);
    const topFps = new Set<string>();
    const botFps = new Set<string>();
    for (const { l } of top) {
      const fp = fingerprint(l);
      if (fp) topFps.add(fp);
    }
    for (const { l } of bot) {
      const fp = fingerprint(l);
      if (fp) botFps.add(fp);
    }
    for (const fp of new Set([...topFps, ...botFps])) {
      counts.set(fp, (counts.get(fp) ?? 0) + 1);
    }
    bands.push({ topFps, botFps });
  }

  const threshold = Math.max(
    HEADER_FOOTER_MIN_PAGES,
    Math.ceil(pages.length * HEADER_FOOTER_RATIO),
  );
  const repeat = new Set<string>();
  for (const [fp, n] of counts) if (n >= threshold) repeat.add(fp);

  return pageLines.map((lines) => {
    const nonEmptyIdx = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.trim().length > 0);
    const topIdx = new Set(nonEmptyIdx.slice(0, HEADER_FOOTER_CANDIDATES).map((x) => x.i));
    const botIdx = new Set(nonEmptyIdx.slice(-HEADER_FOOTER_CANDIDATES).map((x) => x.i));

    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const inBand = topIdx.has(i) || botIdx.has(i);
      if (inBand) {
        const fp = fingerprint(l);
        if (fp && repeat.has(fp)) continue;
        if (isPageNumberLike(l)) continue;
      }
      out.push(l);
    }
    return out.join("\n");
  });
}

function stripPageNumberEdges(page: string): string {
  const lines = page.split("\n");
  // strip leading page-number-like lines
  let start = 0;
  while (start < lines.length && (lines[start].trim() === "" || isPageNumberLike(lines[start]))) {
    if (lines[start].trim() !== "" && isPageNumberLike(lines[start])) {
      start++;
    } else if (lines[start].trim() === "") {
      start++;
    } else break;
  }
  let end = lines.length;
  while (end > start) {
    const l = lines[end - 1];
    if (l.trim() === "" || isPageNumberLike(l)) end--;
    else break;
  }
  return lines.slice(start, end).join("\n");
}

function dehyphenate(text: string): string {
  return text.replace(/([A-Za-z]{2,})-\n([a-z]{2,})/g, "$1$2");
}

function repairLineWraps(text: string): string {
  // Process line-by-line so we can preserve paragraph breaks and list markers.
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (i === lines.length - 1) {
      out.push(cur);
      continue;
    }
    const next = lines[i + 1];
    if (cur.trim() === "" || next.trim() === "") {
      out.push(cur);
      continue;
    }
    if (LIST_MARKER_RE.test(next)) {
      out.push(cur);
      continue;
    }
    // Soft-wrap: join with space.
    lines[i + 1] = cur.replace(/\s+$/, "") + " " + next.replace(/^\s+/, "");
  }
  return out.length ? out.concat(lines[lines.length - 1] === out[out.length - 1] ? [] : [lines[lines.length - 1]]).join("\n") : lines.join("\n");
}

// Simpler & more reliable line-wrap repair: scan and merge into a buffer.
function repairLineWrapsSafe(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    let cur = lines[i];
    while (
      i + 1 < lines.length &&
      cur.trim() !== "" &&
      lines[i + 1].trim() !== "" &&
      !LIST_MARKER_RE.test(lines[i + 1])
    ) {
      cur = cur.replace(/\s+$/, "") + " " + lines[i + 1].replace(/^\s+/, "");
      i++;
    }
    out.push(cur);
    i++;
  }
  return out.join("\n");
}

function tidyWhitespace(text: string): string {
  return text
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function chunkLongParagraphs(text: string): string {
  const paragraphs = text.split(/\n{2,}/);
  const out: string[] = [];
  for (const p of paragraphs) {
    const words = p.split(/\s+/).filter(Boolean);
    if (words.length <= PARAGRAPH_MAX_WORDS) {
      out.push(p);
      continue;
    }
    // Split at sentence boundaries, accumulate up to ~PARAGRAPH_MAX_WORDS.
    const sentences = p.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [p];
    let buf: string[] = [];
    let bufWords = 0;
    for (const s of sentences) {
      const sw = s.split(/\s+/).filter(Boolean).length;
      if (bufWords + sw > PARAGRAPH_MAX_WORDS && buf.length) {
        out.push(buf.join("").trim());
        buf = [];
        bufWords = 0;
      }
      buf.push(s);
      bufWords += sw;
    }
    if (buf.length) out.push(buf.join("").trim());
  }
  return out.join("\n\n");
}

export function cleanPdfPages(rawPages: string[]): string[] {
  const normalized = normalizePerPage(rawPages);
  const withoutHF = removeHeadersFooters(normalized);
  return withoutHF.map((page) => {
    let t = dehyphenate(page);
    t = repairLineWrapsSafe(t);
    t = tidyWhitespace(t);
    t = chunkLongParagraphs(t);
    return t;
  });
}
