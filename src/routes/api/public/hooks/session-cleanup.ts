// Daily session cleanup (02:00 UTC).
//   1. Mark `sessions.status='active'` rows as `completed` when every
//      delivery_schedule row for that session is `sent`.
//   2. For each newly-completed session belonging to a free-plan user,
//      send the `upgrade_prompt_template` (config) over WhatsApp.

import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/session-cleanup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import(
          "@/integrations/supabase/client.server"
        );
        const { sendText, sendDocument } = await import("@/lib/wasender.server");
        const { ensureSessionPdfUploaded } = await import("@/lib/session-pdf.server");

        // 1. Find active sessions where no pending/failed-yet-pending items remain.
        const { data: active } = await supabaseAdmin
          .from("sessions")
          .select("id, user_id")
          .eq("status", "active");
        const activeIds = (active ?? []).map((s: any) => s.id as string);


        const { data: pendingRows } = await supabaseAdmin
          .from("delivery_schedule")
          .select("session_id, status")
          .in("session_id", activeIds.length ? activeIds : ["00000000-0000-0000-0000-000000000000"]);

        const unfinished = new Set<string>();
        for (const r of pendingRows ?? []) {
          if (r.status !== "sent") unfinished.add(r.session_id as string);
        }
        const toClose = (active ?? []).filter(
          (s: any) => !unfinished.has(s.id),
        );

        let completed = 0;
        let nudges = 0;
        let pdfs_sent = 0;

        if (toClose.length) {
          await supabaseAdmin
            .from("sessions")
            .update({
              status: "completed",
              completed_at: new Date().toISOString(),
            })
            .in(
              "id",
              toClose.map((s: any) => s.id),
            );
          completed = toClose.length;

          // Reset any bot conversations stuck in session_active for these
          // users back to "general" so the next "new" lands in an idle state.
          const userIds = Array.from(
            new Set(toClose.map((s: any) => s.user_id as string).filter(Boolean)),
          );
          if (userIds.length) {
            await supabaseAdmin
              .from("bot_conversations")
              .update({ state: "general", context: {} })
              .in("user_id", userIds)
              .eq("state", "session_active");
          }
        }

        // 1b. For each newly-completed session: build the recap PDF and send it
        // over WhatsApp. Failures are logged but never block the cleanup.
        for (const s of toClose) {
          try {
            const { data: profile } = await supabaseAdmin
              .from("profiles")
              .select("whatsapp_number, assigned_wa_number_id")
              .eq("id", s.user_id)
              .maybeSingle();
            if (!profile?.whatsapp_number || !profile.assigned_wa_number_id) continue;

            const { data: wa } = await supabaseAdmin
              .from("whatsapp_numbers")
              .select("wasender_session_api_key")
              .eq("id", profile.assigned_wa_number_id)
              .maybeSingle();
            if (!wa?.wasender_session_api_key) continue;

            const { storagePath, fileName } = await ensureSessionPdfUploaded(s.id as string);
            const { data: signed, error: signErr } = await supabaseAdmin.storage
              .from("session-pdfs")
              .createSignedUrl(storagePath, 60 * 60 * 24 * 7, { download: fileName });
            if (signErr || !signed?.signedUrl) {
              console.warn("[session-cleanup] sign pdf failed", signErr);
              continue;
            }

            const { data: titleRow } = await supabaseAdmin
              .from("sessions")
              .select("content_title, recall_name")
              .eq("id", s.id)
              .maybeSingle();
            const title = (titleRow?.content_title as string | null) || "your session";
            const recallName = (titleRow?.recall_name as string | null) ?? null;
            const restartTip = recallName
              ? `\n\n♻️ Send *${recallName}* anytime to restart this set at a new pace.`
              : "";

            await sendDocument({
              sessionApiKey: wa.wasender_session_api_key,
              to: profile.whatsapp_number.replace(/\D/g, ""),
              documentUrl: signed.signedUrl,
              fileName,
              text: `Your Memodrop recap — ${title}${restartTip}`,
            });
            pdfs_sent++;
          } catch (err) {
            console.warn("[session-cleanup] pdf send failed", err);
          }
        }



        // 2. Upgrade nudge for free-plan users.
        const { data: tplRow } = await supabaseAdmin
          .from("config")
          .select("value")
          .eq("key", "upgrade_prompt_template")
          .maybeSingle();
        const tpl = (tplRow?.value as any) ?? null;
        const template: string | null =
          typeof tpl === "string" ? tpl : tpl?.toString?.() ?? null;

        if (template && toClose.length) {
          const paymentLink = "https://memodrop.io/pricing";

          for (const s of toClose) {
            try {
              const { data: profile } = await supabaseAdmin
                .from("profiles")
                .select("whatsapp_number, plan_id, assigned_wa_number_id")
                .eq("id", s.user_id)
                .maybeSingle();
              if (!profile?.whatsapp_number || !profile.plan_id) continue;



              const { data: plan } = await supabaseAdmin
                .from("plans")
                .select("is_free")
                .eq("id", profile.plan_id)
                .maybeSingle();
              if (!plan?.is_free) continue;

              const waId =
                (profile.assigned_wa_number_id as string | null) ?? null;
              if (!waId) continue;


              const { data: wa } = await supabaseAdmin
                .from("whatsapp_numbers")
                .select("wasender_session_api_key")
                .eq("id", waId)
                .maybeSingle();
              if (!wa?.wasender_session_api_key) continue;

              const text = template.replace(/\{payment_link\}/g, paymentLink);
              await sendText({
                sessionApiKey: wa.wasender_session_api_key,
                to: profile.whatsapp_number.replace(/\D/g, ""),
                text,
              });
              nudges++;
            } catch (err) {
              console.warn("[session-cleanup] nudge failed", err);
            }
          }
        }

        return Response.json({ ok: true, completed, nudges_sent: nudges, pdfs_sent });
      },
    },
  },
});
