// Superadmin server functions for user account administration.
// Hard-deletes a user from auth.users; FKs cascade for owned data
// (profiles, sessions, invoices, subscriptions, user_roles, whatsapp_otps),
// SET NULL for log tables (bot_conversations, messages_log), and we
// pre-null the few NO ACTION audit FKs (admin_alerts.acknowledged_by,
// config.updated_by, data_purge_log.triggered_by_user) so the delete
// does not get blocked by historical audit rows.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertSuperadmin(ctx: any) {
  const { data, error } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "superadmin",
  });
  if (error) throw error;
  if (!data) throw new Error("Forbidden");
}

export const deleteUserAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      userId: z.string().uuid(),
      confirmEmail: z.string().trim().min(1).max(320),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);

    if (data.userId === context.userId) {
      throw new Error("You cannot delete your own account.");
    }

    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );

    // Load target profile (source of truth for email confirmation).
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, email, name")
      .eq("id", data.userId)
      .maybeSingle();
    if (profileErr) throw profileErr;
    if (!profile) throw new Error("User not found.");

    const expected = (profile.email ?? "").trim().toLowerCase();
    const provided = data.confirmEmail.trim().toLowerCase();
    if (!expected || provided !== expected) {
      throw new Error("Email confirmation does not match.");
    }

    // Refuse to delete another superadmin to prevent lockout / privilege fights.
    const { data: isSuper, error: roleErr } = await supabaseAdmin.rpc(
      "has_role",
      { _user_id: data.userId, _role: "superadmin" },
    );
    if (roleErr) throw roleErr;
    if (isSuper) {
      throw new Error(
        "Refusing to delete another superadmin. Demote them first.",
      );
    }

    // Pre-null audit FKs that are NO ACTION (would otherwise block delete).
    await supabaseAdmin
      .from("admin_alerts")
      .update({ acknowledged_by: null })
      .eq("acknowledged_by", data.userId);
    await supabaseAdmin
      .from("config")
      .update({ updated_by: null })
      .eq("updated_by", data.userId);
    await supabaseAdmin
      .from("data_purge_log")
      .update({ triggered_by_user: null as any })
      .eq("triggered_by_user", data.userId);

    // Hard delete from auth.users — cascades to owned tables.
    const { error: delErr } = await (supabaseAdmin as any).auth.admin.deleteUser(
      data.userId,
    );
    if (delErr) throw delErr;

    // Audit trail in the existing admin alerts feed.
    await supabaseAdmin.from("admin_alerts").insert({
      kind: "user_deleted",
      severity: "info",
      message: `User account deleted: ${profile.email ?? data.userId}`,
      context: {
        deleted_user_id: data.userId,
        deleted_email: profile.email,
        deleted_name: profile.name,
        by: context.userId,
      } as any,
    });

    return { ok: true };
  });
