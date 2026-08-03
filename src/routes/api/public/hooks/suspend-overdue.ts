// Daily sweeper: hard-suspends subscriptions that have been past_due for
// more than 48 hours. Pauses pending WhatsApp deliveries and notifies the
// user. Called by pg_cron (see scheduled job).
import { createFileRoute } from "@tanstack/react-router";
import { GRACE_PERIOD_MS } from "@/lib/billing/access";

export const Route = createFileRoute("/api/public/hooks/suspend-overdue")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { sendBillingNotice, suspensionNoticeText, getPortalUrlForUser } =
          await import("@/lib/billing/notices.server");

        const cutoff = new Date(Date.now() - GRACE_PERIOD_MS).toISOString();
        const { data: overdue, error } = await supabaseAdmin
          .from("subscriptions")
          .select("id, user_id")
          .eq("billing_status", "past_due")
          .lte("payment_failed_at", cutoff);
        if (error) throw error;

        let suspended = 0;
        for (const sub of overdue ?? []) {
          try {
            await supabaseAdmin
              .from("subscriptions")
              .update({
                billing_status: "suspended",
                status: "past_due",
                updated_at: new Date().toISOString(),
              })
              .eq("id", sub.id);

            await supabaseAdmin
              .from("profiles")
              .update({ account_status: "suspended", plan_status: "suspended" })
              .eq("id", sub.user_id);

            // Freeze pending WhatsApp deliveries for this user. The
            // delivery_status enum has no "paused" value, so we mark them
            // failed with a clear reason — they'll be skipped by the worker
            // and can be re-queued on reactivation.
            const { data: userSessions } = await supabaseAdmin
              .from("sessions").select("id").eq("user_id", sub.user_id);
            const sessionIds = (userSessions ?? []).map((s: any) => s.id);
            if (sessionIds.length) {
              await supabaseAdmin
                .from("delivery_schedule")
                .update({
                  status: "failed",
                  failure_reason: "paused: subscription suspended (48h grace expired)",
                })
                .in("session_id", sessionIds)
                .eq("status", "pending");
            }

            const portalUrl = await getPortalUrlForUser(supabaseAdmin, sub.user_id);
            await sendBillingNotice(
              supabaseAdmin,
              sub.user_id,
              suspensionNoticeText(portalUrl),
            );
            suspended++;
          } catch (e: any) {
            console.error("[suspend-overdue] row failed", { id: sub.id, error: e?.message });
          }
        }

        return Response.json({ ok: true, scanned: overdue?.length ?? 0, suspended });
      },
    },
  },
});
