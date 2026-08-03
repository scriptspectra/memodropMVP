// YouTube transcript fetcher — backed by TranscriptAPI.com.

export type YoutubeTranscript = {
  videoId: string;
  title: string | null;
  language: string;
  markdown: string;
  wordCount: number;
};

const VIDEO_ID_REGEX =
  /(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;

const TRANSCRIPTAPI_BASE = "https://transcriptapi.com/api/v2";
const FETCH_TIMEOUT_MS = 30_000;

export const PRIVATE_VIDEO_MSG =
  "This video is private or unavailable. Please try a different video.";
export const TIMEOUT_MSG =
  "This video took too long to process. Please try again.";

export function extractVideoId(url: string): string | null {
  const m = url.match(VIDEO_ID_REGEX);
  return m?.[1] ?? null;
}

// Canonical dedupe key for a YouTube URL. Falls back to the trimmed,
// lowercased URL when we can't extract a video ID (keeps old behavior).
export function youtubeDedupeKey(url: string): string {
  const id = extractVideoId(url);
  if (id) return `youtube:${id}`;
  return `youtube:${url.trim().toLowerCase()}`;
}


type TranscriptApiResponse = {
  video_id: string;
  language: string;
  transcript: string;
  metadata?: {
    title?: string;
    author_name?: string;
    author_url?: string;
    thumbnail_url?: string;
  };
};

export async function fetchYoutubeTranscript(url: string): Promise<YoutubeTranscript> {
  const apiKey = process.env.TRANSCRIPTAPI_API_KEY;
  if (!apiKey) throw new Error("TRANSCRIPTAPI_API_KEY is not configured.");

  const videoId = extractVideoId(url);
  if (!videoId) throw new Error("Could not parse a YouTube video ID from that link.");

  const params = new URLSearchParams({
    video_url: videoId,
    format: "text",
    include_timestamp: "false",
    send_metadata: "true",
  });
  const endpoint = `${TRANSCRIPTAPI_BASE}/youtube/transcript?${params.toString()}`;

  const data = await callWithRetry(endpoint, apiKey);

  const cleaned = cleanTranscriptText(data.transcript ?? "");
  if (!cleaned) {
    throw new Error("Transcript came back empty for this video.");
  }

  const title = data.metadata?.title?.trim() || null;
  const author = data.metadata?.author_name?.trim() || null;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const header: string[] = [];
  header.push(`# ${title ?? "YouTube transcript"}`);
  if (author) header.push(`_Channel: ${author}_`);
  header.push(`Source: ${watchUrl}`);

  // Split the long single block into ~200-word paragraphs at sentence boundaries
  // so the AI has structured input instead of one giant wall of text.
  const paragraphs = chunkIntoParagraphs(cleaned, 200);
  const markdown = `${header.join("\n")}\n\n${paragraphs.join("\n\n")}`;

  return {
    videoId,
    title,
    language: data.language ?? "en",
    markdown,
    wordCount: cleaned.split(/\s+/).filter(Boolean).length,
  };
}

async function fetchWithTimeout(endpoint: string, apiKey: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(endpoint, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function callWithRetry(
  endpoint: string,
  apiKey: string,
): Promise<TranscriptApiResponse> {
  const RETRYABLE = new Set([408, 429, 503]);
  let lastErr: unknown = null;
  let timedOutOnce = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(endpoint, apiKey);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        if (!timedOutOnce) {
          timedOutOnce = true;
          lastErr = err;
          continue; // retry once
        }
        throw new Error(TIMEOUT_MSG);
      }
      throw err;
    }

    if (res.ok) {
      return (await res.json()) as TranscriptApiResponse;
    }

    if (res.status === 401) throw new Error("TranscriptAPI key is invalid or revoked.");
    if (res.status === 402) throw new Error("TranscriptAPI credits exhausted — top up to continue.");
    if (res.status === 403) throw new Error(PRIVATE_VIDEO_MSG);

    if (res.status === 404) {
      const body = await res.text().catch(() => "");
      if (/private|unavailable/i.test(body)) throw new Error(PRIVATE_VIDEO_MSG);
      throw new Error("This video has no transcript available.");
    }

    if (RETRYABLE.has(res.status) && attempt < 2) {
      const retryAfter = Number(res.headers.get("Retry-After"));
      const delayMs =
        (Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter
          : Math.pow(2, attempt)) * 1000;
      await new Promise((r) => setTimeout(r, delayMs));
      lastErr = new Error(`TranscriptAPI ${res.status}`);
      continue;
    }

    const body = await res.text().catch(() => "");
    if (/private|unavailable/i.test(body)) throw new Error(PRIVATE_VIDEO_MSG);
    throw new Error(
      `TranscriptAPI request failed (${res.status})${body ? `: ${body.slice(0, 200)}` : ""}`,
    );
  }
  throw (lastErr as Error) ?? new Error("TranscriptAPI request failed after retries.");
}

function cleanTranscriptText(raw: string): string {
  return raw
    .replace(/\[\s*\d+(?:\.\d+)?\s*s\s*\]/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Split into ~targetWords paragraphs at the next sentence boundary (./!/?).
function chunkIntoParagraphs(text: string, targetWords: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= targetWords) return [text];

  const paragraphs: string[] = [];
  let buf: string[] = [];
  for (const w of words) {
    buf.push(w);
    if (buf.length >= targetWords && /[.!?]$/.test(w)) {
      paragraphs.push(buf.join(" "));
      buf = [];
    }
  }
  if (buf.length) {
    if (paragraphs.length && buf.length < targetWords / 2) {
      paragraphs[paragraphs.length - 1] += " " + buf.join(" ");
    } else {
      paragraphs.push(buf.join(" "));
    }
  }
  return paragraphs;
}

export function truncateToWords(
  markdown: string,
  maxWords: number,
): {
  truncated: string;
  wordCountUsed: number;
  wordCountTotal: number;
  coverageHint: string | null;
  coveragePercent: number | null;
  coverageEndingQuote: string | null;
} {
  const words = markdown.split(/\s+/).filter(Boolean);
  const total = words.length;
  if (total <= maxWords) {
    return {
      truncated: markdown,
      wordCountUsed: total,
      wordCountTotal: total,
      coverageHint: null,
      coveragePercent: null,
      coverageEndingQuote: null,
    };
  }

  const slice = words.slice(0, maxWords).join(" ");
  const lastBoundary = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf(".\n"),
    slice.lastIndexOf("!\n"),
    slice.lastIndexOf("?\n"),
  );

  let cut: string;
  if (lastBoundary > 0 && lastBoundary >= slice.length * 0.5) {
    cut = slice.slice(0, lastBoundary + 1);
  } else {
    cut = slice;
  }

  const used = cut.split(/\s+/).filter(Boolean).length;
  const percent = Math.max(1, Math.min(99, Math.round((used / total) * 100)));
  // Last ~8 words of the kept portion give the user a recognisable anchor.
  const tailWords = cut
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(-8)
    .join(" ")
    .replace(/[",.;:!?]+$/, "");
  const endingQuote = `…${tailWords}`;
  const coverageHint = `about ${percent}% of the transcript (ending around "${endingQuote}")`;
  return {
    truncated: `${cut.trim()}\n\n[truncated]`,
    wordCountUsed: used,
    wordCountTotal: total,
    coverageHint,
    coveragePercent: percent,
    coverageEndingQuote: endingQuote,
  };
}
