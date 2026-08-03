// WaSender webhook receiver.
// Public endpoint (no auth) — we verify the X-Webhook-Signature header
// against the per-session webhook_secret we generated and pushed to
// WaSender when the session was created. Always ack 200 fast.

import { createFileRoute } from "@tanstack/react-router";
import { createHmac } from "crypto";

export const Route = createFileRoute("/api/public/webhooks/wasender")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const signature = request.headers.get("x-webhook-signature") ?? "";
        const raw = await request.text();

        let payload: any;
        try {
          payload = JSON.parse(raw);
        } catch {
          return new Response("Bad JSON", { status: 400 });
        }

        const event: string =
          payload?.event ?? payload?.type ?? "(no-event)";

        const sessionId = String(
          payload?.sessionId ??
            payload?.session_id ??
            payload?.data?.sessionId ??
            payload?.data?.session_id ??
            payload?.session?.id ??
            "",
        );

        console.log(
          `[wasender webhook] received event=${event} sessionId=${sessionId || "(none)"}`,
        );




        const { supabaseAdmin } = await import(
          "@/integrations/supabase/client.server"
        );
        const { safeEqual } = await import("@/lib/wasender.server");

        // Find the wa_number row that owns this session.
        // 1) Try matching by wasender_instance_id (legacy/expected case).
        // 2) Fall back to matching by wasender_session_api_key because WaSender
        //    can send that key as sessionId instead of the numeric session id.
        // 3) Finally, match by webhook signature against stored secrets.
        let waNumber: any = null;
        let matchPath = "none";

        if (sessionId) {
          const { data: rows } = await supabaseAdmin
            .from("whatsapp_numbers")
            .select("*")
            .eq("wasender_instance_id", sessionId)
            .limit(1);
          if (rows && rows[0]) {
            waNumber = rows[0];
            matchPath = "instance_id";
          }
        }

        if (!waNumber && sessionId) {
          const { data: rows } = await supabaseAdmin
            .from("whatsapp_numbers")
            .select("*")
            .eq("wasender_session_api_key", sessionId)
            .limit(1);
          if (rows && rows[0]) {
            waNumber = rows[0];
            matchPath = "session_api_key";
          }
        }

        if (!waNumber && signature) {
          const { data: rows } = await supabaseAdmin
            .from("whatsapp_numbers")
            .select("*")
            .not("webhook_secret", "is", null)
            .limit(100);

          for (const row of rows ?? []) {
            if (
              row.webhook_secret &&
              matchesWebhookSignature(signature, row.webhook_secret, raw, safeEqual)
            ) {
              waNumber = row;
              matchPath = "signature";
              break;
            }
          }
        }

        if (!waNumber) {
          console.warn(
            `[wasender webhook] no whatsapp_numbers row matched sessionId=${sessionId} hasSig=${!!signature} event=${event}`,
          );
          // unknown session — ack so WaSender doesn't keep retrying
          return new Response("ok", { status: 200 });
        }

        // Always verify signature against the resolved row's secret.
        if (waNumber.webhook_secret) {
          if (
            !signature ||
            !matchesWebhookSignature(
              signature,
              waNumber.webhook_secret,
              raw,
              safeEqual,
            )
          ) {
            const refreshedSecret = await refreshWebhookSecret(
              waNumber,
              signature,
              raw,
              safeEqual,
              supabaseAdmin,
            );
            if (refreshedSecret) {
              waNumber.webhook_secret = refreshedSecret;
              matchPath = `${matchPath}:refreshed_secret`;
            } else {
              console.warn(
                `[wasender webhook] invalid signature for waNumber=${waNumber.id} event=${event} matchPath=${matchPath}`,
              );
              return new Response("Invalid signature", { status: 401 });
            }
          }
        }

        console.log(
          `[wasender webhook] matched waNumber=${waNumber.id} via ${matchPath} event=${event}`,
        );

        // Self-heal: ensure the WaSender session is subscribed to the current
        // event list (notably messages.update for poll votes). Idempotent;
        // only PATCHes once per row (gated by webhook_events_synced_at).
        try {
          await ensureSessionEventsSynced(waNumber, supabaseAdmin);
        } catch (err) {
          console.warn(
            `[wasender webhook] failed to sync session events for waNumber=${waNumber.id}`,
            err,
          );
        }

        // Run dispatch inline — queueMicrotask gets killed by the Worker
        // once the Response is returned. Dispatch is fast (< 5s ack budget).
        try {
          await dispatch(payload, event, waNumber, supabaseAdmin);
        } catch (err) {
          console.error(
            `[wasender webhook] dispatch failed event=${event}`,
            err,
          );
        }


        return new Response("ok", { status: 200 });
      },
      GET: async () => new Response("ok", { status: 200 }),
    },
  },
});

function matchesWebhookSignature(
  signature: string,
  secret: string,
  rawBody: string,
  safeEqual: (a: string, b: string) => boolean,
) {
  const normalized = signature.replace(/^sha256=/i, "").trim();
  const expectedHex = createHmac("sha256", secret).update(rawBody).digest("hex");
  const expectedBase64 = createHmac("sha256", secret)
    .update(rawBody)
    .digest("base64");

  return [secret, expectedHex, expectedBase64].some(
    (candidate) =>
      normalized.length === candidate.length && safeEqual(normalized, candidate),
  );
}

async function refreshWebhookSecret(
  waNumber: any,
  signature: string,
  rawBody: string,
  safeEqual: (a: string, b: string) => boolean,
  admin: import("@supabase/supabase-js").SupabaseClient,
) {
  if (!waNumber.wasender_instance_id) return null;

  try {
    const { getSession } = await import("@/lib/wasender.server");
    const response: any = await getSession(waNumber.wasender_instance_id);
    const session = response?.data ?? response;
    const webhookSecret = session?.webhook_secret ?? null;

    if (
      webhookSecret &&
      matchesWebhookSignature(signature, webhookSecret, rawBody, safeEqual)
    ) {
      const update: Record<string, string> = {
        webhook_secret: webhookSecret,
        last_synced_at: new Date().toISOString(),
      };
      if (session?.api_key) update.wasender_session_api_key = session.api_key;

      await admin.from("whatsapp_numbers").update(update).eq("id", waNumber.id);
      console.log(
        `[wasender webhook] refreshed webhook secret for waNumber=${waNumber.id}`,
      );
      return webhookSecret;
    }
  } catch (err) {
    console.warn(
      `[wasender webhook] failed to refresh webhook secret for waNumber=${waNumber.id}`,
      err,
    );
  }

  return null;
}

function stripJidSuffix(jid: string): string {
  return (jid ?? "").split("@")[0] ?? "";
}

/**
 * Resolve a real E.164 phone for the sender. Baileys may put an `@lid`
 * Linked Identity in remoteJid; that's NOT routable by WaSender's
 * /send-message endpoint. WaSender's newer payloads include
 * `cleanedSenderPn` / `cleanedParticipantPn` — prefer those.
 */
function resolveRealPhone(msg: any, fromJid: string): string | null {
  const cleaned: string[] = [
    msg?.key?.cleanedParticipantPn,
    msg?.key?.cleanedSenderPn,
    msg?.cleanedParticipantPn,
    msg?.cleanedSenderPn,
  ].filter((v) => typeof v === "string" && v.length > 0);
  for (const c of cleaned) {
    const digits = c.replace(/\D/g, "");
    if (digits) return digits;
  }

  const candidates: string[] = [
    msg?.key?.senderPn,
    msg?.key?.participantPn,
    msg?.senderPn,
    msg?.participantPn,
    msg?.key?.participant,
    msg?.participant,
  ].filter((v) => typeof v === "string" && v.length > 0);

  if (typeof fromJid === "string" && fromJid.includes("@s.whatsapp.net")) {
    candidates.unshift(fromJid);
  }

  for (const cand of candidates) {
    if (cand.includes("@s.whatsapp.net")) {
      const digits = stripJidSuffix(cand).replace(/\D/g, "");
      if (digits) return digits;
    }
  }

  if (typeof fromJid === "string" && fromJid.includes("@lid")) {
    return null;
  }

  const digits = stripJidSuffix(fromJid).replace(/\D/g, "");
  return digits || null;
}

async function dispatch(
  payload: any,
  event: string,
  waNumber: any,
  admin: import("@supabase/supabase-js").SupabaseClient,
) {
  // Session status change → mirror into whatsapp_numbers.connection_status
  if (event.includes("session.status")) {
    const status: string =
      payload?.data?.status ?? payload?.status ?? "unknown";
    const previous: string | null = waNumber.connection_status ?? null;
    await admin
      .from("whatsapp_numbers")
      .update({
        connection_status: status,
        last_synced_at: new Date().toISOString(),
        ...(payload?.data?.phone_number
          ? { phone_number: payload.data.phone_number }
          : {}),
      })
      .eq("id", waNumber.id);

    // Raise admin alerts on restriction transitions.
    const { isRestrictedConnection, isHealthyConnection } = await import(
      "@/lib/wa-health"
    );
    const wasRestricted = isRestrictedConnection(previous);
    const nowRestricted = isRestrictedConnection(status);
    const nowHealthy = isHealthyConnection(status);

    if (nowRestricted && !wasRestricted) {
      await admin.from("admin_alerts").insert({
        kind: "wa_number_restricted",
        severity: "critical",
        wa_number_id: waNumber.id,
        message: `WhatsApp number ${waNumber.phone_number ?? waNumber.id} flipped to "${status}".`,
        context: {
          previous,
          new: status,
          event,
          payload_excerpt: payload?.data ?? null,
        },
      });
    } else if (nowHealthy && wasRestricted) {
      await admin.from("admin_alerts").insert({
        kind: "wa_number_recovered",
        severity: "info",
        wa_number_id: waNumber.id,
        message: `WhatsApp number ${waNumber.phone_number ?? waNumber.id} recovered (now "${status}").`,
        context: { previous, new: status, event },
      });
      // Clear circuit-breaker state on recovery so the scheduler can resume.
      await admin
        .from("whatsapp_numbers")
        .update({ consecutive_send_failures: 0, cooldown_until: null })
        .eq("id", waNumber.id);
    }
    return;
  }


  if (event.includes("qrcode") || event.includes("qr.")) {
    const qr = payload?.data?.qrCode ?? payload?.data?.qr ?? null;
    if (qr) {
      await admin
        .from("whatsapp_numbers")
        .update({ qr_code: qr, last_synced_at: new Date().toISOString() })
        .eq("id", waNumber.id);
    }
    return;
  }

  // WaSender fires both messages.upsert AND messages.received for the same
  // message — process only upsert to avoid double-dispatch.
  if (event.includes("message.received") || event.includes("messages.received")) {
    console.log(
      `[wasender webhook] ignoring ${event} — handled via messages.upsert`,
    );
    return;
  }

  // poll.results — cleartext poll-vote event from WaSender. Preferred path.
  // Payload: { data: { key: {remoteJid,...}, pollResult: [{name, voters: [jid]}] } }
  if (event.includes("poll.results") || event.includes("poll.result")) {
    await handlePollResults(payload, waNumber, admin);
    return;
  }



  if (event.includes("messages.upsert")) {
    const raw = payload?.data?.messages ?? payload?.messages ?? payload?.data;
    const list: any[] = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object"
        ? [raw]
        : [];

    if (list.length === 0) {
      console.warn(`[wasender webhook] messages.upsert with no messages`);
      return;
    }

    const { handleIncoming } = await import("@/lib/bot.server");

    for (const msg of list) {
      const fromJid: string =
        msg?.key?.remoteJid ?? msg?.from ?? msg?.sender ?? "";
      const fromMe: boolean = msg?.key?.fromMe ?? false;

      // Capture outgoing poll-creation echoes so we can decrypt votes later.
      // This is the ONLY place we get the poll's messageSecret + message id.
      if (fromMe && msg?.message?.pollCreationMessageV3) {
        try {
          await capturePollCreation(admin, waNumber.id, msg);
        } catch (err) {
          console.warn(
            `[wasender webhook] failed to capture outgoing poll`,
            err,
          );
        }
      }

      if (fromMe) continue;
      if (fromJid.includes("@g.us")) continue;


      const text: string =
        msg?.messageBody ??
        msg?.message?.conversation ??
        msg?.message?.extendedTextMessage?.text ??
        msg?.message?.imageMessage?.caption ??
        msg?.message?.documentMessage?.caption ??
        msg?.body ??
        msg?.text ??
        "";

      const doc = msg?.message?.documentMessage ?? msg?.document ?? null;
      const messageId: string | null = msg?.key?.id ?? msg?.id ?? null;
      let pdfMedia:
        | {
            messageId: string;
            mimetype: string;
            mediaKey: string;
            url: string;
            fileName: string | null;
            fileSha256: string | null;
            fileLength: number | string | null;
          }
        | null = null;
      let unsupportedDocType: string | null = null;
      const isPdf =
        doc &&
        (doc.mimetype === "application/pdf" ||
          /\.pdf$/i.test(doc.fileName ?? doc.filename ?? ""));
      if (doc && messageId && isPdf) {
        const url = doc.url ?? doc.directPath ?? doc.mediaUrl ?? "";
        const mediaKey = doc.mediaKey ?? doc.media_key ?? "";
        if (url && mediaKey) {
          pdfMedia = {
            messageId,
            mimetype: doc.mimetype ?? "application/pdf",
            mediaKey,
            url,
            fileName: doc.fileName ?? doc.filename ?? null,
            fileSha256: doc.fileSha256 ?? null,
            fileLength: doc.fileLength ?? null,
          };
        } else {
          console.warn(
            `[wasender webhook] documentMessage missing url/mediaKey — cannot decrypt`,
          );
        }
      } else if (doc && !isPdf) {
        unsupportedDocType =
          doc.mimetype ?? doc.fileName ?? doc.filename ?? "document";
      } else {
        const m = msg?.message ?? {};
        if (m.imageMessage) unsupportedDocType = "image";
        else if (m.audioMessage) unsupportedDocType = "audio";
        else if (m.videoMessage) unsupportedDocType = "video";
        else if (m.stickerMessage) unsupportedDocType = "sticker";
      }

      // Poll votes no longer arrive via messages.upsert — they come through
      // messages.update (handled in its own branch). Keep this null here.
      const pollResponse: string | null = null;

      // Prefer a real phone JID over Baileys @lid (Linked Identity), which
      // is NOT routable by WaSender /send-message (returns 422).
      const phone = resolveRealPhone(msg, fromJid);
      if (!phone) {
        console.warn(
          `[wasender webhook] no routable phone for jid=${fromJid} — skipping (LID with no senderPn)`,
        );
        continue;
      }

      if (!text && !pdfMedia && !pollResponse && !unsupportedDocType) {
        console.log(
          `[wasender webhook] skipping unsupported message from ${phone}`,
        );
        continue;
      }

      const sessionApiKey: string | undefined =
        waNumber.wasender_session_api_key ?? payload?.sessionApiKey;
      if (!sessionApiKey) {
        console.warn(
          `[wasender webhook] no session api key on wa_number ${waNumber.id}`,
        );
        continue;
      }

      console.log(
        `[wasender webhook] dispatching to bot from=${phone} hasText=${!!text} hasPdf=${!!pdfMedia} hasPoll=${!!pollResponse} unsupportedDoc=${unsupportedDocType ?? "no"}`,
      );

      await handleIncoming({
        admin,
        waNumberId: waNumber.id,
        sessionApiKey,
        fromPhone: phone,
        text,
        pdfMedia,
        pollResponse,
        unsupportedDocType,
      });
    }
    return;
  }

  // Poll votes — Baileys delivers them as messages.update with a pollUpdates
  // array. Each entry is an encrypted vote we decrypt against the original
  // poll's stored messageSecret.
  // The SAME event also carries delivery status (server_ack/delivery_ack/read)
  // for plain text messages — handleDeliveryAcks consumes those.
  if (event.includes("messages.update")) {
    await handleDeliveryAcks(payload, admin);
    await handlePollVoteUpdates(payload, waNumber, admin);
    return;
  }

  console.log(`[wasender webhook] unhandled event=${event}`);
}

// --------------------------------------------------------------------------
// Poll capture + decrypt helpers
// --------------------------------------------------------------------------

/**
 * Handle WaSender's cleartext `poll.results` webhook event.
 * Payload shape:
 *   data: {
 *     key: { remoteJid, fromMe, id },
 *     pollResult: [{ name: string, voters: string[] }, ...]
 *   }
 * The chat's `remoteJid` IS the voter for 1:1 conversations. For our use
 * case polls are always single-select, so we just pick the option whose
 * `voters` includes that JID. If the user clears their vote, no option
 * matches and we ignore the event.
 */
async function handlePollResults(
  payload: any,
  waNumber: any,
  admin: import("@supabase/supabase-js").SupabaseClient,
): Promise<void> {
  const data = payload?.data ?? {};
  const pollResult: any[] = Array.isArray(data?.pollResult)
    ? data.pollResult
    : [];
  const pollMsgId: string | null = data?.key?.id ?? data?.id ?? null;
  const voterJid: string = data?.key?.remoteJid ?? data?.remoteJid ?? "";

  if (pollResult.length === 0) {
    console.log(`[wasender webhook] poll.results with empty pollResult`);
    return;
  }

  // Try to match the voter explicitly first (works when WaSender includes a
  // phone-format JID). WhatsApp increasingly sends "@lid" linked-identifier
  // JIDs that have no relation to the user's phone, so we fall back to "any
  // option with voters" — for 1:1 polls there is only one voter anyway.
  const voterDigits = voterJid.split("@")[0]?.replace(/\D/g, "") ?? "";
  let matchedOption = pollResult.find((opt: any) => {
    const voters: string[] = Array.isArray(opt?.voters) ? opt.voters : [];
    return voters.some((v) => {
      if (typeof v !== "string") return false;
      if (v === voterJid) return true;
      const vDigits = v.split("@")[0]?.replace(/\D/g, "") ?? "";
      return vDigits.length > 0 && vDigits === voterDigits;
    });
  });
  if (!matchedOption) {
    matchedOption = pollResult.find(
      (opt: any) => Array.isArray(opt?.voters) && opt.voters.length > 0,
    );
  }

  if (!matchedOption) {
    console.log(
      `[wasender webhook] poll.results — no option has voters (vote cleared?)`,
    );
    return;
  }

  const optionName: string =
    typeof matchedOption?.name === "string" ? matchedOption.name : "";
  if (!optionName) {
    console.warn(`[wasender webhook] poll.results matched option has no name`);
    return;
  }

  // Route reply back to the original poll recipient. We can't trust the LID
  // voter JID, so look up the phone we sent the poll to via poll_messages.
  let phone = "";
  if (pollMsgId) {
    const { data: pollRow } = await admin
      .from("poll_messages")
      .select("to_phone")
      .eq("wa_number_id", waNumber.id)
      .eq("message_id", pollMsgId)
      .maybeSingle();
    if (pollRow?.to_phone) phone = String(pollRow.to_phone).replace(/\D/g, "");
  }
  if (!phone && voterDigits && !voterJid.includes("@lid")) {
    phone = voterDigits;
  }
  if (!phone) {
    console.warn(
      `[wasender webhook] poll.results — no routable phone (pollId=${pollMsgId} voterJid=${voterJid})`,
    );
    return;
  }

  const sessionApiKey: string | undefined =
    waNumber.wasender_session_api_key ?? payload?.sessionApiKey;
  if (!sessionApiKey) {
    console.warn(
      `[wasender webhook] poll.results — no session api key on wa_number ${waNumber.id}`,
    );
    return;
  }

  console.log(
    `[wasender webhook] dispatching poll vote (poll.results) from=${phone} option=${optionName} pollId=${pollMsgId}`,
  );

  const { handleIncoming } = await import("@/lib/bot.server");
  await handleIncoming({
    admin,
    waNumberId: waNumber.id,
    sessionApiKey,
    fromPhone: phone,
    text: "",
    pdfMedia: null,
    pollResponse: optionName,
    pollMessageId: pollMsgId,
    unsupportedDocType: null,
  });
}

// --------------------------------------------------------------------------


/**
 * Persist an outgoing poll-creation message so we can decrypt incoming votes.
 * Called from the messages.upsert branch when msg.key.fromMe is true and
 * msg.message.pollCreationMessageV3 is present.
 */
async function capturePollCreation(
  admin: import("@supabase/supabase-js").SupabaseClient,
  waNumberId: string,
  msg: any,
): Promise<void> {
  const messageId: string | null = msg?.key?.id ?? msg?.id ?? null;
  if (!messageId) return;

  const poll = msg.message.pollCreationMessageV3;
  const question: string = poll?.name ?? "";
  const optionsRaw: any[] = Array.isArray(poll?.options) ? poll.options : [];
  const options: string[] = optionsRaw
    .map((o: any) => (typeof o?.optionName === "string" ? o.optionName : null))
    .filter((s: string | null): s is string => !!s);

  const secretB64: string | null =
    msg?.message?.messageContextInfo?.messageSecret ?? null;
  if (!secretB64 || options.length === 0) {
    console.warn(
      `[wasender webhook] outgoing poll missing secret or options — id=${messageId}`,
    );
    return;
  }

  const senderJid: string =
    msg?.key?.remoteJid ?? msg?.remoteJid ?? "";
  const toPhone: string =
    msg?.key?.cleanedSenderPn ?? (senderJid.split("@")[0] ?? "");

  const { error } = await admin
    .from("poll_messages")
    .upsert(
      {
        wa_number_id: waNumberId,
        message_id: messageId,
        sender_jid: senderJid,
        to_phone: toPhone,
        question,
        options,
        // bytea: send hex with the postgres `\x` prefix so PostgREST stores raw bytes.
        message_secret: `\\x${Buffer.from(secretB64, "base64").toString("hex")}`,
      },
      { onConflict: "wa_number_id,message_id" },
    );

  if (error) {
    console.warn(
      `[wasender webhook] failed to persist poll_messages id=${messageId}: ${error.message}`,
    );
  } else {
    console.log(
      `[wasender webhook] captured outgoing poll id=${messageId} options=${JSON.stringify(options)}`,
    );
  }
}

async function handlePollVoteUpdates(
  payload: any,
  waNumber: any,
  admin: import("@supabase/supabase-js").SupabaseClient,
): Promise<void> {
  const raw = payload?.data?.messages ?? payload?.messages ?? payload?.data;
  const list: any[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? [raw]
      : [];

  if (list.length === 0) {
    console.log(`[wasender webhook] messages.update with no entries`);
    return;
  }

  const sessionApiKey: string | undefined =
    waNumber.wasender_session_api_key ?? payload?.sessionApiKey;
  if (!sessionApiKey) {
    console.warn(
      `[wasender webhook] messages.update — no session api key on wa_number ${waNumber.id}`,
    );
    return;
  }

  const { decryptPollVote, matchOptions } = await import(
    "@/lib/wa-poll-decrypt.server"
  );
  const { handleIncoming } = await import("@/lib/bot.server");

  for (const entry of list) {
    const pollUpdates: any[] = Array.isArray(entry?.pollUpdates)
      ? entry.pollUpdates
      : Array.isArray(entry?.update?.pollUpdates)
        ? entry.update.pollUpdates
        : [];
    if (pollUpdates.length === 0) continue;

    // The parent poll's message id is on entry.key.id (the poll we sent).
    const pollMsgId: string | null =
      entry?.key?.id ?? entry?.update?.key?.id ?? null;
    const pollCreatorJid: string =
      entry?.key?.remoteJid ?? entry?.update?.key?.remoteJid ?? "";
    if (!pollMsgId) {
      console.warn(`[wasender webhook] poll update missing parent message id`);
      continue;
    }

    // Look up the stored poll (secret + option list).
    const { data: pollRow } = await admin
      .from("poll_messages")
      .select("message_secret, options, to_phone, sender_jid")
      .eq("wa_number_id", waNumber.id)
      .eq("message_id", pollMsgId)
      .maybeSingle();

    if (!pollRow) {
      console.warn(
        `[wasender webhook] no stored poll for id=${pollMsgId} — vote ignored`,
      );
      continue;
    }

    const messageSecret = bytesFromPgBytea(pollRow.message_secret);
    if (!messageSecret) {
      console.warn(
        `[wasender webhook] stored poll secret unreadable id=${pollMsgId}`,
      );
      continue;
    }
    const options: string[] = Array.isArray(pollRow.options)
      ? (pollRow.options as string[])
      : [];

    for (const upd of pollUpdates) {
      const enc =
        upd?.vote ?? upd?.encPollVote ?? upd?.pollUpdateMessage?.vote ?? null;
      const encPayloadB64: string | null =
        enc?.encPayload ?? enc?.payload ?? null;
      const encIvB64: string | null = enc?.encIv ?? enc?.iv ?? null;
      const voterJid: string =
        upd?.pollUpdateMessageKey?.remoteJid ??
        upd?.pollUpdateMessageKey?.participant ??
        upd?.key?.remoteJid ??
        pollCreatorJid;

      if (!encPayloadB64 || !encIvB64) {
        console.warn(
          `[wasender webhook] poll vote missing encPayload/encIv id=${pollMsgId}`,
        );
        continue;
      }

      let selectedNames: (string | null)[] = [];
      try {
        const hashes = decryptPollVote({
          encPayload: Buffer.from(encPayloadB64, "base64"),
          encIv: Buffer.from(encIvB64, "base64"),
          messageSecret,
          pollCreatorJid,
          pollMsgId,
          voterJid,
        });
        selectedNames = matchOptions(hashes, options);
      } catch (err) {
        console.error(
          `[wasender webhook] poll decrypt failed id=${pollMsgId}`,
          err,
        );
        continue;
      }

      const optionName = selectedNames.find((s) => !!s) ?? null;
      if (!optionName) {
        console.warn(
          `[wasender webhook] decrypted vote did not match any option id=${pollMsgId}`,
        );
        continue;
      }

      // Route back to the original poll recipient (the user who voted).
      const phone =
        pollRow.to_phone ||
        (typeof voterJid === "string"
          ? (voterJid.split("@")[0] ?? "").replace(/\D/g, "")
          : "");
      if (!phone) {
        console.warn(
          `[wasender webhook] no phone to route poll vote id=${pollMsgId}`,
        );
        continue;
      }

      console.log(
        `[wasender webhook] dispatching poll vote from=${phone} option=${optionName} pollId=${pollMsgId}`,
      );

      await handleIncoming({
        admin,
        waNumberId: waNumber.id,
        sessionApiKey,
        fromPhone: phone,
        text: "",
        pdfMedia: null,
        pollResponse: optionName,
        pollMessageId: pollMsgId,
        unsupportedDocType: null,
      });
    }
  }
}

/**
 * Parse the bytea value returned by PostgREST. It may arrive as a Node Buffer,
 * a base64 string, or the pg "\\x..." hex form depending on the client config.
 */
function bytesFromPgBytea(value: any): Buffer | null {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string") {
    if (value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
    try {
      return Buffer.from(value, "base64");
    } catch {
      return null;
    }
  }
  return null;
}

// --------------------------------------------------------------------------
// Session self-heal: keep WaSender's webhook_events list in sync with code.
// --------------------------------------------------------------------------

const SYNCED_TTL_MS = 24 * 60 * 60 * 1000;

async function ensureSessionEventsSynced(
  waNumber: any,
  admin: import("@supabase/supabase-js").SupabaseClient,
): Promise<void> {
  const syncedAt = waNumber.webhook_events_synced_at
    ? new Date(waNumber.webhook_events_synced_at).getTime()
    : 0;
  if (syncedAt && Date.now() - syncedAt < SYNCED_TTL_MS) return;
  if (!waNumber.wasender_instance_id) return;

  const { updateSessionWebhookEvents } = await import("@/lib/wasender.server");
  try {
    await updateSessionWebhookEvents(waNumber.wasender_instance_id);
    await admin
      .from("whatsapp_numbers")
      .update({ webhook_events_synced_at: new Date().toISOString() })
      .eq("id", waNumber.id);
    console.log(
      `[wasender webhook] synced webhook events for waNumber=${waNumber.id}`,
    );
  } catch (err) {
    console.warn(
      `[wasender webhook] updateSessionWebhookEvents failed waNumber=${waNumber.id}`,
      err,
    );
  }
}

// --------------------------------------------------------------------------
// Delivery ack handling
// --------------------------------------------------------------------------

// Forward-only ordering of WhatsApp delivery acks. Higher index = stronger.
const ACK_RANK: Record<string, number> = {
  pending_ack: 0,
  server_ack: 1,
  delivery_ack: 2,
  read: 3,
  played: 4,
};

function normalizeAckStatus(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).toLowerCase().trim();
  if (!s) return null;
  // WaSender/Baileys variants we accept and map onto our enum.
  if (s === "server_ack" || s === "delivered_to_server" || s === "sent") return "server_ack";
  if (s === "delivery_ack" || s === "delivered" || s === "delivered_to_recipient") return "delivery_ack";
  if (s === "read" || s === "seen") return "read";
  if (s === "played") return "played";
  if (s === "pending" || s === "pending_ack") return "pending_ack";
  return null;
}

/**
 * Extract message-id + delivery-status pairs from a messages.update payload.
 * Baileys/WaSender shapes vary — we accept the common ones.
 */
function extractAckEntries(payload: any): { messageId: string; status: string }[] {
  const raw = payload?.data?.messages ?? payload?.messages ?? payload?.data;
  const list: any[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? [raw]
      : [];
  const out: { messageId: string; status: string }[] = [];
  for (const entry of list) {
    const messageId: string | null =
      entry?.key?.id ?? entry?.update?.key?.id ?? entry?.id ?? null;
    if (!messageId) continue;
    const rawStatus =
      entry?.update?.status ??
      entry?.status ??
      entry?.update?.messageStubType ??
      null;
    const status = normalizeAckStatus(rawStatus);
    if (!status) continue;
    out.push({ messageId, status });
  }
  return out;
}

async function handleDeliveryAcks(
  payload: any,
  admin: import("@supabase/supabase-js").SupabaseClient,
): Promise<void> {
  const entries = extractAckEntries(payload);
  if (entries.length === 0) return;

  for (const { messageId, status } of entries) {
    const { data: row } = await admin
      .from("delivery_schedule")
      .select("id, ack_status")
      .eq("wasender_message_id", messageId)
      .maybeSingle();
    if (!row) continue;

    const currentRank = ACK_RANK[row.ack_status ?? "pending_ack"] ?? 0;
    const nextRank = ACK_RANK[status] ?? 0;
    if (nextRank <= currentRank) continue;

    await admin
      .from("delivery_schedule")
      .update({ ack_status: status })
      .eq("id", row.id);

    console.log(
      `[wasender webhook] ack ${row.ack_status ?? "pending_ack"} -> ${status} for delivery_schedule=${row.id} msg=${messageId}`,
    );
  }
}

