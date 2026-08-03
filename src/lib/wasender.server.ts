// Server-only WaSender API client. Uses the Personal Access Token (PAT)
// configured as WASENDER_API_TOKEN. PAT goes in the Authorization header.
//
// WaSender signs incoming webhooks using the per-session "Webhook Secret"
// you push when creating/updating the session. We generate that secret
// per session and store it in `whatsapp_numbers.webhook_secret`.

const BASE = "https://wasenderapi.com/api";

function pat() {
  const token = process.env.WASENDER_API_TOKEN;
  if (!token) throw new Error("WASENDER_API_TOKEN is not configured");
  return token;
}

async function call<T = unknown>(
  path: string,
  init: RequestInit = {},
  token: string = pat(),
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  const body = text ? safeJson(text) : null;
  if (!res.ok) {
    throw new Error(
      `WaSender ${init.method ?? "GET"} ${path} → ${res.status}: ${
        text.slice(0, 400) || res.statusText
      }`,
    );
  }
  return body as T;
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

function toInternationalPhoneNumber(phoneNumber: string) {
  const digits = phoneNumber.replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw new Error("Phone number must be in international format, e.g. +9477XXXXXXXX");
  }
  return `+${digits}`;
}

function toWaRecipient(recipient: string) {
  // Group JIDs are already routable identifiers; phone numbers should be E.164.
  if (recipient.includes("@")) return recipient;
  return toInternationalPhoneNumber(recipient);
}

function safeLogValue(value: unknown) {
  return String(value)
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[redacted]");
}

export function getWaSenderMessageId(response: unknown): string | null {
  const body = response as any;
  const msgId = body?.data?.msgId ?? body?.msgId ?? body?.messageId ?? null;
  return msgId === null || msgId === undefined ? null : String(msgId);
}

export type WaSenderSession = {
  id: number;
  name: string;
  phone_number?: string | null;
  status?: string;
  api_key?: string;
  webhook_secret?: string | null;
  webhook_url?: string | null;
  webhook_enabled?: boolean;
  webhook_events?: string[];
};

// Webhook events we subscribe each WaSender session to.
// - messages.upsert: inbound & outbound messages
// - poll.results: poll-vote updates (cleartext: { pollResult: [{name, voters}] })
// - messages.update: kept as a fallback for older sessions that deliver poll
//   votes via Baileys pollUpdates (we decrypt those in wa-poll-decrypt.server)
// - session.status: connection state changes
// - qrcode.updated: QR refresh for pairing
//
// Subscribing to "poll.results" is the programmatic equivalent of WaSender's
// "Poll Results" toggle in the dashboard — no manual UI step needed.
export const WEBHOOK_EVENTS = [
  "messages.upsert",
  "poll.results",
  "messages.update",
  "session.status",
  "qrcode.updated",
] as const;


export async function updateSessionWebhookEvents(
  sessionId: number | string,
): Promise<void> {
  // PUT /whatsapp-sessions/{id} — updates the session config in place.
  await call(`/whatsapp-sessions/${sessionId}`, {
    method: "PUT",
    body: JSON.stringify({ webhook_events: WEBHOOK_EVENTS }),
  });
}


export async function createSession(input: {
  name: string;
  phoneNumber: string;
  webhookUrl: string;
  webhookSecret: string;
}): Promise<WaSenderSession> {
  const res = await call<{ data: WaSenderSession } | WaSenderSession>(
    "/whatsapp-sessions",
    {
      method: "POST",
      body: JSON.stringify({
        name: input.name,
        phone_number: toInternationalPhoneNumber(input.phoneNumber),
        webhook_url: input.webhookUrl,
        webhook_enabled: true,
        webhook_secret: input.webhookSecret,
        webhook_events: WEBHOOK_EVENTS,

        account_protection: true,
        log_messages: true,
        read_incoming_messages: true,
        // Poll Results: enabled automatically by including "poll.results" in
        // WEBHOOK_EVENTS — no manual toggle in the WaSender UI required.


      }),
    },
  );
  return (res as any).data ?? (res as WaSenderSession);
}

export async function connectSession(sessionId: number | string) {
  return call(`/whatsapp-sessions/${sessionId}/connect`, { method: "POST" });
}

export async function getQrCode(sessionId: number | string) {
  // Returns { data: { qrCode: "data:image/png;base64,..." } } shape
  return call<{ data?: { qrCode?: string; qr?: string } } | any>(
    `/whatsapp-sessions/${sessionId}/qrcode`,
  );
}

export async function getSession(sessionId: number | string) {
  return call<{ data: WaSenderSession } | WaSenderSession>(
    `/whatsapp-sessions/${sessionId}`,
  );
}

// Paginated session activity log: status_change, session_restarted,
// qrcode_generated, message_sent_failed, etc. Used to diagnose why a
// session dropped into "need_scan" (logged_out, connection_replaced,
// bad_session, ...).
export type WaSessionLogEntry = {
  id: number;
  whatsapp_session_id: number;
  event_type: string;
  status?: string | null;
  message?: string | null;
  reason?: string | null;
  details?: unknown;
  occurred_at: string;
};
export async function getSessionLogs(
  sessionId: number | string,
  opts: { page?: number; perPage?: number } = {},
) {
  const page = opts.page ?? 1;
  const perPage = Math.min(Math.max(opts.perPage ?? 30, 1), 100);
  return call<{
    success?: boolean;
    data: {
      current_page: number;
      data: WaSessionLogEntry[];
      last_page: number;
      per_page: number;
      total: number;
    };
  }>(`/whatsapp-sessions/${sessionId}/session-logs?page=${page}&per_page=${perPage}`);
}


export async function getStatus(sessionApiKey: string) {
  return call<any>(`/status`, {}, sessionApiKey);
}

// Look up the delivery status of a single sent message. Used by the
// undelivered-message reconciler and ad-hoc ops checks.
// Returns whatever WaSender's GET /messages/{id} replies with — typically
// includes a `status` field: queued/sent/server_ack/delivery_ack/read.
export async function getMessageStatus(sessionApiKey: string, messageId: string) {
  return call<any>(`/messages/${encodeURIComponent(messageId)}`, {}, sessionApiKey);
}

export async function deleteSession(sessionId: number | string) {
  return call(`/whatsapp-sessions/${sessionId}`, { method: "DELETE" });
}

export async function disconnectSession(sessionId: number | string) {
  return call(`/whatsapp-sessions/${sessionId}/disconnect`, { method: "POST" });
}

// Send text. Per WaSender docs, send-message uses the SESSION API KEY
// (returned when the session is created), not the PAT.
// Auto-retries once on 429 (account_protection throttle) after a 6s sleep.
export async function sendText(opts: {
  sessionApiKey: string;
  to: string; // E.164 without "+" or with — WaSender accepts both
  text: string;
}) {
  const body = JSON.stringify({ to: opts.to, text: opts.text });
  try {
    return await call(
      "/send-message",
      { method: "POST", body },
      opts.sessionApiKey,
    );
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg.includes("→ 429")) {
      await new Promise((r) => setTimeout(r, 6000));
      return await call(
        "/send-message",
        { method: "POST", body },
        opts.sessionApiKey,
      );
    }
    throw err;
  }
}

// Send a document (e.g. PDF) by URL. WaSender POST /send-message:
//   { to, documentUrl, fileName?, text? }
export async function sendDocument(opts: {
  sessionApiKey: string;
  to: string;
  documentUrl: string;
  fileName?: string;
  text?: string;
}) {
  const body = JSON.stringify({
    to: opts.to,
    documentUrl: opts.documentUrl,
    ...(opts.fileName ? { fileName: opts.fileName } : {}),
    ...(opts.text ? { text: opts.text } : {}),
  });
  try {
    return await call(
      "/send-message",
      { method: "POST", body },
      opts.sessionApiKey,
    );
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg.includes("→ 429")) {
      await new Promise((r) => setTimeout(r, 6000));
      return await call(
        "/send-message",
        { method: "POST", body },
        opts.sessionApiKey,
      );
    }
    throw err;
  }
}

// Send an interactive poll. Per WaSender docs (POST /send-message):
//   { to, poll: { question, options: string[2..12], multiSelect? } }
// Same 429 retry behaviour as sendText.
export async function sendPoll(opts: {
  sessionApiKey: string;
  to: string;
  question: string;
  options: string[];
  multiSelect?: boolean;
}) {
  if (opts.options.length < 2 || opts.options.length > 12) {
    throw new Error("sendPoll: options must be between 2 and 12");
  }
  const to = toWaRecipient(opts.to);
  const body = JSON.stringify({
    to,
    poll: {
      question: opts.question,
      options: opts.options,
      multiSelect: opts.multiSelect ?? false,
    },
  });
  try {
    const response = await call(
      "/send-message",
      { method: "POST", body },
      opts.sessionApiKey,
    );
    console.log(
      `[wasender] poll accepted to=${to} question=${JSON.stringify(opts.question).slice(0, 120)} response=${safeLogValue(JSON.stringify(response)).slice(0, 500)}`,
    );
    return response;
  } catch (err: any) {
    const msg = String(err?.message ?? err);
    if (msg.includes("→ 429")) {
      await new Promise((r) => setTimeout(r, 6000));
      const response = await call(
        "/send-message",
        { method: "POST", body },
        opts.sessionApiKey,
      );
      console.log(
        `[wasender] poll accepted after retry to=${to} question=${JSON.stringify(opts.question).slice(0, 120)} response=${safeLogValue(JSON.stringify(response)).slice(0, 500)}`,
      );
      return response;
    }
    console.error(
      `[wasender] poll failed to=${to} question=${JSON.stringify(opts.question).slice(0, 120)} error=${safeLogValue(msg).slice(0, 700)}`,
    );
    throw err;
  }
}

// Decrypt a Baileys-encrypted media file. WhatsApp media URLs return
// AES-encrypted bytes; this endpoint decrypts server-side and returns a
// publicUrl valid for ~1h that serves the plaintext file.
// Docs: https://wasenderapi.com/api-docs/messages/decrypt-media-file
export async function decryptMedia(opts: {
  sessionApiKey: string;
  messageId: string;
  mediaKind:
    | "imageMessage"
    | "videoMessage"
    | "audioMessage"
    | "documentMessage"
    | "stickerMessage";
  media: {
    url: string;
    mediaKey: string;
    mimetype?: string | null;
    fileSha256?: string | null;
    fileLength?: number | string | null;
    fileName?: string | null;
  };
}): Promise<{ publicUrl: string }> {
  let res: { success: boolean; publicUrl: string } | undefined;
  try {
    res = await call<{ success: boolean; publicUrl: string }>(
      "/decrypt-media",
      {
        method: "POST",
        body: JSON.stringify({
          data: {
            messages: {
              key: { id: opts.messageId },
              message: { [opts.mediaKind]: opts.media },
            },
          },
        }),
      },
      opts.sessionApiKey,
    );
  } catch (err: any) {
    const raw = String(err?.message ?? err ?? "");
    console.error("[wasender] decryptMedia failed:", raw);
    if (/exceeds the .* storage limit/i.test(raw) || /size .* exceeds/i.test(raw)) {
      throw new Error("MEDIA_TOO_LARGE");
    }
    throw new Error("MEDIA_DECRYPT_FAILED");
  }
  if (!res?.publicUrl) {
    throw new Error("MEDIA_DECRYPT_FAILED");
  }
  return { publicUrl: res.publicUrl };
}

// Constant-time string compare for webhook signature verification.
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export function randomSecret(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}
