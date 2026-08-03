// Dedicated route for long-running study-set generation.
// Webhook handler triggers this fire-and-forget so the WaSender ack is fast
// and the AI work runs to completion outside the webhook's 5s budget.

import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/generate-session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Require the Supabase publishable key so random external callers
        // can't trigger generation runs.
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        let body: { convoId?: string } = {};
        try {
          body = (await request.json()) as { convoId?: string };
        } catch {
          return new Response("Bad JSON", { status: 400 });
        }
        const convoId = body.convoId;
        if (!convoId) return new Response("Missing convoId", { status: 400 });

        const { supabaseAdmin } = await import(
          "@/integrations/supabase/client.server"
        );
        const { generateSession } = await import("@/lib/session-generator.server");
        const { renderContentLimitMessage } = await import("@/lib/bot.server");
        const { sendText } = await import("@/lib/wasender.server");

        const { data: convo, error: convoErr } = await supabaseAdmin
          .from("bot_conversations")
          .select("*")
          .eq("id", convoId)
          .single();
        if (convoErr || !convo) {
          console.error(`[generate-session] convo ${convoId} not found`, convoErr);
          return new Response("convo not found", { status: 404 });
        }

        const ctx: any = convo.context ?? {};
        const source = ctx.source;
        const flashcardCount = ctx.flashcard_count as number | undefined;
        const timeGapMinutes = ctx.time_gap_minutes as number | undefined;
        const sessionApiKey: string | undefined =
          ctx.session_api_key ??
          (await getSessionApiKey(supabaseAdmin, convo.wa_number_id));

        const fromPhone = convo.user_phone as string;
        const safeReply = async (text: string) => {
          try {
            if (sessionApiKey)
              await sendText({ sessionApiKey, to: fromPhone, text });
          } catch (err) {
            console.warn(`[generate-session] reply failed`, err);
          }
        };

        if (!source || !flashcardCount || !timeGapMinutes) {
          await safeReply("Something went wrong, let's start over. Type *new*.");
          await supabaseAdmin
            .from("bot_conversations")
            .update({ state: "general", context: {} })
            .eq("id", convoId);
          return Response.json({ ok: false, reason: "missing context" });
        }

        let userId = convo.user_id as string | null;
        if (!userId) {
          userId = await resolveUserId(supabaseAdmin, fromPhone);
        }
        if (!userId) {
          await safeReply(
            "I couldn't find your Memodrop account linked to this number. Please sign up at memodrop.app first.",
          );
          await supabaseAdmin
            .from("bot_conversations")
            .update({ state: "general", context: {} })
            .eq("id", convoId);
          return Response.json({ ok: false, reason: "no user" });
        }

        const planId = await resolvePlanId(supabaseAdmin, userId);

        // Race-proof second cap check (webhook → dispatch hop is async).
        const { loadUserPlan, countMonthlyUploads, overCapMessage } = await import(
          "@/lib/bot.server"
        );
        const plan = await loadUserPlan(supabaseAdmin, userId);
        if (plan) {
          const used = await countMonthlyUploads(supabaseAdmin, userId);
          if (used >= plan.max_uploads_per_month) {
            await safeReply(overCapMessage(plan.display_name, plan.max_uploads_per_month));
            await supabaseAdmin
              .from("bot_conversations")
              .update({ state: "general", context: {} })
              .eq("id", convoId);
            return Response.json({ ok: false, reason: "over_monthly_cap" });
          }
          if (flashcardCount > plan.max_flashcards_per_session) {
            await safeReply("That flashcard count exceeds your plan's limit. Type *new* to try again.");
            await supabaseAdmin
              .from("bot_conversations")
              .update({ state: "general", context: {} })
              .eq("id", convoId);
            return Response.json({ ok: false, reason: "over_flashcard_cap" });
          }
        }


        try {
          const result = await generateSession({
            admin: supabaseAdmin,
            userId,
            planId,
            waNumberId: convo.wa_number_id,
            sessionApiKey: sessionApiKey ?? null,
            input: source,
            flashcardCount,
            timeGapMinutes,
            recallName: (ctx.recall_name as string | null) ?? null,
            startAtIso: (ctx.start_at_iso as string | null) ?? null,
          });

          if (result.truncatedHint) {
            const tmpl = await renderContentLimitMessage(
              supabaseAdmin,
              result.truncatedPercent,
              result.truncatedEndingQuote,
              result.truncatedHint,
            );
            if (tmpl) await safeReply(tmpl);
          }
          if (result.shortfallNote) {
            await safeReply(result.shortfallNote);
          }
          await supabaseAdmin
            .from("bot_conversations")
            .update({ state: "session_active" })
            .eq("id", convoId);
          return Response.json({ ok: true });
        } catch (err: any) {
          console.error(`[generate-session] failed`, err);
          await safeReply(
            "I hit a snag generating your set 😕\n\nSorry, I had trouble processing your content. Type *new* to try again.",
          );
          await supabaseAdmin
            .from("bot_conversations")
            .update({ state: "general", context: {} })
            .eq("id", convoId);
          return Response.json({ ok: false, error: String(err?.message ?? err) });
        }
      },
    },
  },
});

async function getSessionApiKey(admin: any, waNumberId: string | null): Promise<string | undefined> {
  if (!waNumberId) return undefined;
  const { data } = await admin
    .from("whatsapp_numbers")
    .select("wasender_session_api_key")
    .eq("id", waNumberId)
    .maybeSingle();
  return data?.wasender_session_api_key ?? undefined;
}

async function resolveUserId(admin: any, phone: string): Promise<string | null> {
  const normalized = phone.replace(/\D/g, "");
  const { data } = await admin
    .from("profiles")
    .select("id, whatsapp_number")
    .or(`whatsapp_number.eq.${phone},whatsapp_number.eq.+${normalized},whatsapp_number.eq.${normalized}`)
    .maybeSingle();
  return data?.id ?? null;
}

async function resolvePlanId(admin: any, userId: string): Promise<string | null> {
  const { data } = await admin
    .from("profiles")
    .select("plan_id")
    .eq("id", userId)
    .maybeSingle();
  return data?.plan_id ?? null;
}
