// Superadmin server functions for managing WaSender sessions.
// All require an authenticated superadmin.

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

function publicBaseUrl() {
  return (
    process.env.PUBLIC_APP_URL ??
    "https://memodropmvp.lovable.app"
  );
}

// Create a new WaSender session and link it to a (new) whatsapp_numbers row.
// Returns the row id + first QR code if available.
export const createWaSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      label: z.string().min(2).max(60),
      phoneNumber: z
        .string()
        .trim()
        .regex(/^\+?[1-9]\d{7,14}$/, "Phone number must be in international format, e.g. +9477XXXXXXXX"),
      maxCapacity: z.number().int().min(1).max(2000).default(500),
      notes: z.string().max(500).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");

    const webhookSecret = wa.randomSecret(32);
    const webhookUrl = `${publicBaseUrl()}/api/public/webhooks/wasender`;

    // WaSender requires the international phone number as a string.
    const normalizedPhone = `+${data.phoneNumber.replace(/\D/g, "")}`;

    const session = await wa.createSession({
      name: data.label,
      phoneNumber: normalizedPhone,
      webhookUrl,
      webhookSecret,
    });
    // session.api_key is needed to send messages
    const sessionId = String(session.id);
    const apiKey = (session as any).api_key ?? null;
    const actualWebhookSecret = (session as any).webhook_secret ?? webhookSecret;

    // Try to start the connection so a QR is generated
    try {
      await wa.connectSession(sessionId);
    } catch (e) {
      console.warn("connect failed, will retry from UI", e);
    }

    const { data: row, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .insert({
        phone_number: normalizedPhone,
        wasender_instance_id: sessionId,
        wasender_session_api_key: apiKey,
        webhook_secret: actualWebhookSecret,
        connection_status: "connecting",
        max_user_capacity: data.maxCapacity,
        notes: data.notes ?? null,
        status: "active",
      })
      .select("id, phone_number, wasender_instance_id, connection_status")
      .single();
    if (error) throw error;

    return { row, sessionId };
  });

// Fetch the current QR code (base64 png) for a session.
// When `force` is true, disconnect+reconnect first so WaSender mints a fresh QR
// (the previous one may have expired after ~20s).
export const fetchWaQr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      waNumberId: z.string().uuid(),
      force: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");

    const { data: row, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, wasender_instance_id, qr_code, connection_status")
      .eq("id", data.waNumberId)
      .single();
    if (error) throw error;
    if (!row.wasender_instance_id) throw new Error("No WaSender session linked");

    if (data.force) {
      // Clear stale QR so the UI doesn't keep showing an expired image
      await supabaseAdmin
        .from("whatsapp_numbers")
        .update({ qr_code: null, connection_status: "connecting" })
        .eq("id", row.id);
      try {
        await wa.disconnectSession(row.wasender_instance_id);
      } catch (e) {
        console.warn("disconnect before refresh failed", e);
      }
      try {
        await wa.connectSession(row.wasender_instance_id);
      } catch (e) {
        console.warn("reconnect failed", e);
      }
    }

    // Poll a couple of times — WaSender needs a moment to mint the QR after connect.
    const attempts = data.force ? 6 : 1;
    for (let i = 0; i < attempts; i++) {
      try {
        const res: any = await wa.getQrCode(row.wasender_instance_id);
        const qr =
          res?.data?.qrCode ?? res?.data?.qr ?? res?.qrCode ?? res?.qr ?? null;
        if (qr) {
          await supabaseAdmin
            .from("whatsapp_numbers")
            .update({ qr_code: qr, last_synced_at: new Date().toISOString() })
            .eq("id", row.id);
          return { qr, status: row.connection_status };
        }
      } catch (e) {
        console.warn("qr fetch failed", e);
      }
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1000));
    }
    return { qr: data.force ? null : row.qr_code, status: row.connection_status };
  });

// Refresh status from WaSender and persist
export const syncWaSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ waNumberId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");
    const { data: row, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, wasender_instance_id")
      .eq("id", data.waNumberId)
      .single();
    if (error) throw error;
    if (!row.wasender_instance_id) throw new Error("No session linked");
    let s: any;
    try {
      const res: any = await wa.getSession(row.wasender_instance_id);
      s = res?.data ?? res;
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (/→\s*404/.test(msg)) {
        await supabaseAdmin
          .from("whatsapp_numbers")
          .update({
            connection_status: "missing",
            last_synced_at: new Date().toISOString(),
          })
          .eq("id", row.id);
        throw new Error(
          `WaSender session ${row.wasender_instance_id} no longer exists on the connected WaSender account. It was likely deleted in the WaSender dashboard, or the WASENDER_API_KEY now belongs to a different account.`,
        );
      }
      // Strip HTML and truncate so the toast stays readable.
      const clean = msg
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
      throw new Error(clean || "WaSender request failed");
    }
    const update: any = {
      connection_status: s?.status ?? "unknown",
      last_synced_at: new Date().toISOString(),
    };
    if (s?.phone_number) update.phone_number = s.phone_number;
    if (s?.api_key) update.wasender_session_api_key = s.api_key;
    if (s?.webhook_secret) update.webhook_secret = s.webhook_secret;
    await supabaseAdmin.from("whatsapp_numbers").update(update).eq("id", row.id);
    return { status: update.connection_status, phone: s?.phone_number ?? null };

  });

// Recreate a WaSender session for an existing local row (e.g. when the
// upstream session was deleted on WaSender). Keeps the same whatsapp_numbers
// row, so all assigned users and historical refs stay attached — no migration.
export const recreateWaSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ waNumberId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");

    const { data: row, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, phone_number, wasender_instance_id, notes")
      .eq("id", data.waNumberId)
      .single();
    if (error) throw error;

    // Best-effort delete the old upstream session — ignore 404 / any failure.
    if (row.wasender_instance_id) {
      try {
        await wa.deleteSession(row.wasender_instance_id);
      } catch (e) {
        console.warn("recreate: old wasender deleteSession failed", e);
      }
    }

    const webhookSecret = wa.randomSecret(32);
    const webhookUrl = `${publicBaseUrl()}/api/public/webhooks/wasender`;
    const normalizedPhone = `+${row.phone_number.replace(/\D/g, "")}`;
    const label = (row.notes?.slice(0, 60) || `memodrop-${normalizedPhone}`)
      .replace(/\s+/g, "-");

    let session: any;
    try {
      session = await wa.createSession({
        name: label,
        phoneNumber: normalizedPhone,
        webhookUrl,
        webhookSecret,
      });
    } catch (e: any) {
      const msg = String(e?.message ?? e)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200);
      throw new Error(msg || "WaSender createSession failed");
    }

    const newSessionId = String(session.id);
    const newApiKey = (session as any).api_key ?? null;
    const actualWebhookSecret =
      (session as any).webhook_secret ?? webhookSecret;

    try {
      await wa.connectSession(newSessionId);
    } catch (e) {
      console.warn("recreate: connectSession failed, UI will retry", e);
    }

    const { error: updErr } = await supabaseAdmin
      .from("whatsapp_numbers")
      .update({
        wasender_instance_id: newSessionId,
        wasender_session_api_key: newApiKey,
        webhook_secret: actualWebhookSecret,
        qr_code: null,
        connection_status: "connecting",
        status: "active",
        last_synced_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    if (updErr) throw new Error(updErr.message);

    return { rowId: row.id, sessionId: newSessionId };
  });

// Delete a session at WaSender and the local row.
export const deleteWaSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ waNumberId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");
    const { data: row } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, wasender_instance_id")
      .eq("id", data.waNumberId)
      .single();

    // Block delete if any users are still assigned to this number.
    const { count: assignedCount, error: countErr } = await supabaseAdmin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("assigned_wa_number_id", data.waNumberId);
    if (countErr) throw new Error(countErr.message);
    if ((assignedCount ?? 0) > 0) {
      throw new Error(
        `${assignedCount} user(s) are still assigned to this number. Mark it Restricted and migrate users first.`,
      );
    }

    if (row?.wasender_instance_id) {
      try {
        await wa.deleteSession(row.wasender_instance_id);
      } catch (e) {
        console.warn("wasender delete failed", e);
      }
    }

    // Null out historical FK refs that don't cascade.
    await supabaseAdmin
      .from("delivery_schedule")
      .update({ wa_number_id: null })
      .eq("wa_number_id", data.waNumberId);
    await supabaseAdmin
      .from("messages_log")
      .update({ wa_number_id: null })
      .eq("wa_number_id", data.waNumberId);

    const { error: delErr } = await supabaseAdmin
      .from("whatsapp_numbers")
      .delete()
      .eq("id", data.waNumberId);
    if (delErr) throw new Error(delErr.message);
    return { ok: true };
  });

// List numbers (admin-elevated read; saves the client an RLS round-trip)
export const listWaNumbers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const { data, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select(
        "id, phone_number, wasender_instance_id, status, current_user_count, max_user_capacity, notes, connection_status, qr_code, last_synced_at, wasender_session_api_key",
      )
      .order("created_at");
    if (error) throw error;
    return data;
  });

// Paginated WaSender session-log viewer. Returns the raw upstream entries
// (event_type, status, message, occurred_at) so the UI can render a table
// and the superadmin can see the exact disconnect reason on need_scan.
export const fetchWaSessionLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      waNumberId: z.string().uuid(),
      page: z.number().int().min(1).max(500).optional(),
      perPage: z.number().int().min(1).max(100).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");
    const { data: row, error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, wasender_instance_id")
      .eq("id", data.waNumberId)
      .single();
    if (error) throw error;
    if (!row.wasender_instance_id) throw new Error("No WaSender session linked");
    try {
      const res = await wa.getSessionLogs(row.wasender_instance_id, {
        page: data.page,
        perPage: data.perPage ?? 30,
      });
      const payload = (res as any).data ?? res;
      return {
        entries: (payload?.data ?? []) as Array<{
          id: number;
          event_type: string;
          status?: string | null;
          message?: string | null;
          reason?: string | null;
          occurred_at: string;
        }>,
        currentPage: payload?.current_page ?? 1,
        lastPage: payload?.last_page ?? 1,
        total: payload?.total ?? 0,
        perPage: payload?.per_page ?? (data.perPage ?? 30),
      };
    } catch (e: any) {
      const msg = String(e?.message ?? e)
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 300);
      throw new Error(msg || "Failed to fetch session logs");
    }
  });


// Flip a number's lifecycle status. Used to mark "restricted" so the load
// balancer stops assigning new users to it, or to mark "migrated" once all
// users have been moved off.
export const setWaNumberStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      waNumberId: z.string().uuid(),
      status: z.enum(["active", "restricted", "suspended", "migrated"]),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const { error } = await supabaseAdmin
      .from("whatsapp_numbers")
      .update({ status: data.status })
      .eq("id", data.waNumberId);
    if (error) throw error;
    return { ok: true };
  });

// Migrate every profile currently assigned to a (restricted) number onto a
// target active number. Notifies each migrated user via the target number's
// session, adjusts counts, and marks the source number as "migrated".
export const migrateWaUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      fromWaNumberId: z.string().uuid(),
      toWaNumberId: z.string().uuid(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    if (data.fromWaNumberId === data.toWaNumberId) {
      throw new Error("Source and target must differ");
    }
    const { supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    const wa = await import("@/lib/wasender.server");

    const { data: from, error: fromErr } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, current_user_count, status")
      .eq("id", data.fromWaNumberId)
      .single();
    if (fromErr) throw fromErr;

    const { data: to, error: toErr } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("id, current_user_count, max_user_capacity, status, wasender_session_api_key")
      .eq("id", data.toWaNumberId)
      .single();
    if (toErr) throw toErr;
    if (to.status !== "active") throw new Error("Target number must be active");
    if (!to.wasender_session_api_key) {
      throw new Error("Target number has no session API key — sync it first");
    }

    const { data: users, error: usersErr } = await supabaseAdmin
      .from("profiles")
      .select("id, name, whatsapp_number")
      .eq("assigned_wa_number_id", data.fromWaNumberId);
    if (usersErr) throw usersErr;

    const list = users ?? [];
    if (list.length + (to.current_user_count ?? 0) > (to.max_user_capacity ?? 0)) {
      throw new Error("Target number does not have enough capacity for all users");
    }

    // Re-point users in one go.
    if (list.length > 0) {
      const { error: updErr } = await supabaseAdmin
        .from("profiles")
        .update({ assigned_wa_number_id: data.toWaNumberId })
        .eq("assigned_wa_number_id", data.fromWaNumberId);
      if (updErr) throw updErr;
    }

    // Adjust counts.
    await supabaseAdmin
      .from("whatsapp_numbers")
      .update({
        current_user_count: Math.max(0, (from.current_user_count ?? 0) - list.length),
        status: "migrated",
      })
      .eq("id", data.fromWaNumberId);
    await supabaseAdmin
      .from("whatsapp_numbers")
      .update({ current_user_count: (to.current_user_count ?? 0) + list.length })
      .eq("id", data.toWaNumberId);

    // Notify each migrated user from the NEW number. Don't fail the whole
    // migration if a single send fails — just log it.
    let notified = 0;
    for (const u of list) {
      if (!u.whatsapp_number) continue;
      try {
        await wa.sendText({
          sessionApiKey: to.wasender_session_api_key,
          to: u.whatsapp_number,
          text: `Hi ${u.name ?? "there"}, your Memodrop lessons will now arrive from this number. Please save it.`,
        });
        notified += 1;
      } catch (e) {
        console.warn(`[migrateWaUsers] notify failed for user=${u.id}`, e);
      }
    }
    return { ok: true, migrated: list.length, notified };
  });
