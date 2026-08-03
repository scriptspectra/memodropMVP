// Reconciles outbound deliveries that WaSender accepted (HTTP 2xx) but
// never confirmed via a messages.update ack. After ACK_DEADLINE_MS we
// requeue the row so the existing deliver-due-items loop resends it.
// After MAX_ATTEMPTS the row is marked failed and an admin alert is raised.
//
// Runs every minute via pg_cron; auth via the publishable apikey header.

import { createFileRoute } from "@tanstack/react-router";


export const Route = createFileRoute("/api/public/hooks/reconcile-undelivered")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }

        // Resend/reconcile is temporarily disabled — it was causing duplicate
        // flashcard deliveries when WaSender acks arrived late. Re-enable once
        // the ack pipeline is reworked.
        return Response.json({
          ok: true,
          disabled: true,
          stuck: 0,
          requeued: 0,
          failed: 0,
        });
      },
    },
  },
});
