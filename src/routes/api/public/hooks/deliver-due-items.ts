// Scheduled job — runs every minute via pg_cron.
// Picks up due delivery_schedule items, sends them via WaSender, marks
// delivered. On send failure: increment retry_count, reschedule with a
// fresh crypto-random offset if retries remain, otherwise mark failed.
//
// Restriction-aware: skips items whose assigned wa_number is unhealthy
// (disconnected/banned/etc.) or in circuit-breaker cooldown. Those items
// stay pending and resume once the number recovers.

import { createFileRoute } from "@tanstack/react-router";

import {
  computeJitterWindowMs,
  pickJitterMs,
} from "@/lib/scheduling/jitter";
import {
  CIRCUIT_COOLDOWN_MS,
  CIRCUIT_THRESHOLD,
  isHealthyConnection,
} from "@/lib/wa-health";

// Window we wait for WaSender to ack a sent message before resending it.
// Tunable in one place. Reconciler runs every minute so 90s is the floor.
const ACK_DEADLINE_MS = 90_000;



export const Route = createFileRoute("/api/public/hooks/deliver-due-items")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { getWaSenderMessageId, sendText, sendPoll } = await import("@/lib/wasender.server");

        const now = new Date().toISOString();
        const { data: due, error } = await supabaseAdmin
          .from("delivery_schedule")
          .select(
            "id, session_id, item_type, item_id, wa_number_id, retry_count, sessions!inner(user_id, status, time_gap_selected_minutes, time_gap_randomisation_factor)",
          )
          .eq("status", "pending")
            .or("ack_status.is.null,ack_status.neq.sending")
          .eq("sessions.status", "active")
          .lte("actual_scheduled_at", now)
          .limit(50);
        if (error) throw error;

        let sent = 0;
        let retried = 0;
        let failed = 0;
        let skipped = 0;

        // Cache wa_number lookups per run so we don't re-fetch each row.
        const waCache = new Map<string, any>();
        const getWa = async (id: string | null) => {
          if (!id) return null;
          if (waCache.has(id)) return waCache.get(id);
          const { data } = await supabaseAdmin
            .from("whatsapp_numbers")
            .select(
              "id, phone_number, wasender_session_api_key, connection_status, cooldown_until, consecutive_send_failures",
            )
            .eq("id", id)
            .maybeSingle();
          waCache.set(id, data ?? null);
          return data ?? null;
        };

        for (const row of due ?? []) {
          try {
            const session = (row as any).sessions;
            const userId = session?.user_id as string;
            const waId = row.wa_number_id;
            if (!waId) {
              await markFailed(supabaseAdmin, row.id, "no wa_number assigned");
              failed++;
              continue;
            }

            // Skip if number is unhealthy or in cooldown — leave pending,
            // do NOT consume a retry. Will be picked up after recovery.
            const wa = await getWa(waId);
            if (!wa) {
              await markFailed(supabaseAdmin, row.id, "wa number not found");
              failed++;
              continue;
            }
            if (!isHealthyConnection(wa.connection_status)) {
              skipped++;
              continue;
            }
            if (wa.cooldown_until && new Date(wa.cooldown_until).getTime() > Date.now()) {
              skipped++;
              continue;
            }
            if (!wa.wasender_session_api_key) {
              await markFailed(supabaseAdmin, row.id, "wa number missing session api key");
              failed++;
              continue;
            }

            const phone = await getPhone(supabaseAdmin, userId);
            if (!phone) {
              await markFailed(supabaseAdmin, row.id, "no whatsapp_number on profile");
              failed++;
              continue;
            }

            const claimed = await claimDelivery(supabaseAdmin, row.id);
            if (!claimed) {
              skipped++;
              continue;
            }

            const rendered = await renderItem(supabaseAdmin, row.item_type, row.item_id, row.session_id);
            if (!rendered) {
              await markFailed(supabaseAdmin, row.id, "item not found");
              failed++;
              continue;
            }

            let pollResponse: unknown = null;
            let textResponse: unknown = null;
            if (rendered.kind === "poll") {
              pollResponse = await sendPoll({
                sessionApiKey: wa.wasender_session_api_key,
                to: phone,
                question: rendered.question,
                options: rendered.options,
              });
            } else {
              textResponse = await sendText({
                sessionApiKey: wa.wasender_session_api_key,
                to: phone,
                text: rendered.text,
              });
            }

            const sentMessageId = getWaSenderMessageId(
              rendered.kind === "poll" ? pollResponse : textResponse,
            );

            await supabaseAdmin
              .from("delivery_schedule")
              .update({
                status: "sent",
                delivered_at: new Date().toISOString(),
                wasender_message_id: sentMessageId,
                ack_status: "pending_ack",
                ack_deadline: new Date(Date.now() + ACK_DEADLINE_MS).toISOString(),
              })
              .eq("id", row.id);

            if (row.item_type === "quiz") {
              await supabaseAdmin
                .from("quizzes")
                .update({
                  delivered: true,
                  delivered_at: new Date().toISOString(),
                  ...(sentMessageId ? { wasender_message_id: sentMessageId } : {}),
                })
                .eq("id", row.item_id);
            } else {
              await supabaseAdmin
                .from("flashcards")
                .update({ delivered: true, delivered_at: new Date().toISOString() })
                .eq("id", row.item_id);
            }

            await supabaseAdmin.from("messages_log").insert({
              user_id: userId,
              direction: "outbound",
              wa_number_id: waId,
              recipient_number: phone,
              message_type: rendered.kind === "poll" && pollResponse ? "poll" : "text",
              wasender_message_id: sentMessageId,
              payload: rendered.kind === "poll" ? (pollResponse as any) : null,
              content_preview: rendered.preview.slice(0, 200),
            });

            // Reset circuit breaker on success.
            if ((wa.consecutive_send_failures ?? 0) > 0 || wa.cooldown_until) {
              await supabaseAdmin
                .from("whatsapp_numbers")
                .update({ consecutive_send_failures: 0, cooldown_until: null })
                .eq("id", waId);
              wa.consecutive_send_failures = 0;
              wa.cooldown_until = null;
            }

            sent++;
            await new Promise((r) => setTimeout(r, 5500));
          } catch (err: any) {
            const reason = String(err?.message ?? err).slice(0, 250);
            // Trip circuit breaker on the assigned number.
            await bumpCircuit(supabaseAdmin, row.wa_number_id, reason, waCache);
            const rescheduled = await markRetryOrFail(supabaseAdmin, row, reason);
            if (rescheduled) retried++;
            else failed++;
          }
        }

        return Response.json({
          ok: true,
          due: due?.length ?? 0,
          sent,
          retried,
          failed,
          skipped,
        });
      },
    },
  },
});

async function getPhone(admin: any, userId: string): Promise<string | null> {
  const { data } = await admin
    .from("profiles")
    .select("whatsapp_number")
    .eq("id", userId)
    .maybeSingle();
  const p: string | undefined = data?.whatsapp_number;
  if (!p) return null;
  return p.replace(/\D/g, "");
}

type Rendered =
  | { kind: "text"; text: string; preview: string }
  | { kind: "poll"; question: string; options: string[]; preview: string };


async function getSessionRecallName(admin: any, sessionId: string): Promise<string | null> {
  const { data } = await admin
    .from("sessions")
    .select("recall_name")
    .eq("id", sessionId)
    .maybeSingle();
  return (data?.recall_name as string | null) ?? null;
}

async function renderItem(admin: any, type: string, id: string, sessionId: string): Promise<Rendered | null> {
  const recallName = await getSessionRecallName(admin, sessionId);
  const tag = recallName ? `*${recallName}* · ` : "";
  if (type === "flashcard") {
    const { data } = await admin
      .from("flashcards")
      .select("index, content")
      .eq("id", id)
      .single();
    if (!data) return null;
    const text = `📚 ${tag}*Flashcard ${data.index + 1}*\n\n${data.content}`;
    return { kind: "text", text, preview: text };
  }
  if (type === "quiz") {
    const { data } = await admin
      .from("quizzes")
      .select("index, question, options")
      .eq("id", id)
      .single();
    if (!data) return null;
    const opts: string[] = Array.isArray(data.options) ? data.options : [];
    if (opts.length < 2) return null;
    const question = `🎯 ${recallName ? recallName + " · " : ""}Quiz ${data.index + 1}: ${data.question}`;
    return {
      kind: "poll",
      question,
      options: opts,
      preview: `${question} | ${opts.join(" / ")}`,
    };
  }
  return null;
}

async function markFailed(admin: any, id: string, reason: string) {
  await admin
    .from("delivery_schedule")
    .update({ status: "failed", failure_reason: reason, ack_status: null })
    .eq("id", id);
}

async function claimDelivery(admin: any, id: string): Promise<boolean> {
  const { data, error } = await admin
    .from("delivery_schedule")
    .update({ ack_status: "sending" })
    .eq("id", id)
    .eq("status", "pending")
    .or("ack_status.is.null,ack_status.neq.sending")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// Increment per-number failure counter; open the circuit + raise an admin
// alert when the threshold is crossed.
async function bumpCircuit(
  admin: any,
  waNumberId: string | null,
  reason: string,
  cache: Map<string, any>,
) {
  if (!waNumberId) return;
  const cached = cache.get(waNumberId);
  const prevCount = Number(cached?.consecutive_send_failures ?? 0);
  const newCount = prevCount + 1;
  const update: Record<string, any> = {
    consecutive_send_failures: newCount,
    last_send_failure_at: new Date().toISOString(),
  };
  let trippedNow = false;
  if (newCount >= CIRCUIT_THRESHOLD) {
    update.cooldown_until = new Date(Date.now() + CIRCUIT_COOLDOWN_MS).toISOString();
    trippedNow = prevCount < CIRCUIT_THRESHOLD;
  }
  await admin.from("whatsapp_numbers").update(update).eq("id", waNumberId);
  if (cached) {
    cached.consecutive_send_failures = newCount;
    if (update.cooldown_until) cached.cooldown_until = update.cooldown_until;
  }
  if (trippedNow) {
    await admin.from("admin_alerts").insert({
      kind: "wa_number_circuit_open",
      severity: "warning",
      wa_number_id: waNumberId,
      message: `Circuit opened on WhatsApp number ${cached?.phone_number ?? waNumberId}: ${CIRCUIT_THRESHOLD} consecutive send failures.`,
      context: {
        consecutive_send_failures: newCount,
        cooldown_minutes: Math.round(CIRCUIT_COOLDOWN_MS / 60_000),
        last_error: reason,
      },
    });
  }
}

// Returns true if the row was rescheduled, false if marked permanently failed.
async function markRetryOrFail(
  admin: any,
  row: any,
  reason: string,
): Promise<boolean> {
  const nextCount = (row.retry_count ?? 0) + 1;
  if (nextCount >= 3) {
    await admin
      .from("delivery_schedule")
      .update({
        status: "failed",
        retry_count: nextCount,
        failure_reason: reason,
        ack_status: null,
      })
      .eq("id", row.id);
    return false;
  }

  const session = row.sessions ?? {};
  const gapMinutes = Number(session.time_gap_selected_minutes ?? 30);
  const randFactor = Number(session.time_gap_randomisation_factor ?? 0.2);
  const windowMs = computeJitterWindowMs(gapMinutes, randFactor);
  // Fresh offset: pick a positive delay from "now" inside the window, so
  // the retry actually waits a bit before going again.
  const delay = Math.abs(pickJitterMs(windowMs)) + 60_000; // at least +1 min
  const nextAt = new Date(Date.now() + delay).toISOString();

  await admin
    .from("delivery_schedule")
    .update({
      status: "pending",
      retry_count: nextCount,
      failure_reason: reason,
      actual_scheduled_at: nextAt,
        ack_status: null,
        ack_deadline: null,
        wasender_message_id: null,
    })
    .eq("id", row.id);
  return true;
}
