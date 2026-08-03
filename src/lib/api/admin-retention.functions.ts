// Superadmin-only trigger for the retention purge. Same logic as the daily
// cron, but tagged with the admin's user id in the audit log.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertSuperadmin(ctx: any) {
  const { data, error } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "superadmin",
  });
  if (error) throw error;
  if (!data) throw new Error("Forbidden");
}

export const runPurgeNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { runFullPurge } = await import("@/lib/retention/purge.server");
    return runFullPurge({
      triggered_by: "manual",
      triggered_by_user: context.userId,
    });
  });
