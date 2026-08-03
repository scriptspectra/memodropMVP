// Daily data purge (03:00 UTC). Delegates to the shared purge helper so the
// admin "Run purge now" button and the cron run identical logic.

import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/hooks/data-purge")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apikey = request.headers.get("apikey") ?? "";
        if (!apikey || apikey !== process.env.SUPABASE_PUBLISHABLE_KEY) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { runFullPurge } = await import("@/lib/retention/purge.server");
        const summary = await runFullPurge({ triggered_by: "auto" });
        return Response.json(summary);
      },
    },
  },
});
