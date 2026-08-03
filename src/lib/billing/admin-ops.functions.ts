// Superadmin-only billing recovery & scenario-simulation server functions.
//
// Every function:
//   1. Runs `requireSupabaseAuth` middleware.
//   2. Re-checks the caller has the `superadmin` role using the
//      `has_role` security-definer RPC. Without this an authenticated
//      regular user could hit these endpoints directly.
//
// The "scenario simulator" functions build a properly-HMAC-signed
// Lemon Squeezy webhook payload and POST it back to the local
// `/api/public/webhooks/lemon-squeezy` route so the same code path
// production uses is exercised.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertSuperadmin(ctx: any) {
  const { data, error } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "superadmin",
  });
  if (error || !data) throw new Error("Forbidden");
}

// ─── Webhook event inspection ─────────────────────────────────────────────

export type WebhookEventRow = {
  id: string;
  event_name: string;
  event_id: string;
  received_at: string;
  processed_at: string | null;
  attempts: number;
  last_error: string | null;
};

export const listWebhookEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WebhookEventRow[]> => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("webhook_events")
      .select("id, event_name, event_id, received_at, processed_at, attempts, last_error")
      .eq("provider", "lemon_squeezy")
      .order("received_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []) as WebhookEventRow[];
  });

export const replayWebhookEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!d?.id) throw new Error("id required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("webhook_events")
      .select("event_name, payload")
      .eq("id", data.id)
      .maybeSingle();
    if (error || !row) throw new Error("Event not found");

    // Reset processing state so the handler runs again.
    await supabaseAdmin
      .from("webhook_events")
      .update({ processed_at: null, last_error: null })
      .eq("id", data.id);

    const { dispatchLemonSqueezyEvent } = await import(
      "@/routes/api/public/webhooks/lemon-squeezy"
    );
    try {
      await dispatchLemonSqueezyEvent(row.event_name as string, row.payload, supabaseAdmin);
      await supabaseAdmin
        .from("webhook_events")
        .update({ processed_at: new Date().toISOString() })
        .eq("id", data.id);
      return { ok: true };
    } catch (e: any) {
      await supabaseAdmin
        .from("webhook_events")
        .update({ last_error: String(e?.message ?? e).slice(0, 1000) })
        .eq("id", data.id);
      throw new Error(e?.message ?? "Dispatch failed");
    }
  });

export const markEventProcessed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!d?.id) throw new Error("id required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("webhook_events")
      .update({ processed_at: new Date().toISOString(), last_error: "marked processed by admin" })
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ─── Subscription resync ──────────────────────────────────────────────────

export const resyncSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { lsSubscriptionId: string }) => {
    if (!d?.lsSubscriptionId) throw new Error("lsSubscriptionId required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getSubscription } = await import("@/lib/lemonsqueezy.server");
    const { resolveConfigForSubscription } = await import("@/lib/payments/provider-config-helpers.server");
    const cfg = await resolveConfigForSubscription(data.lsSubscriptionId);
    const lsSub = await getSubscription(cfg, data.lsSubscriptionId);
    if (!lsSub) throw new Error("Subscription not found at Lemon Squeezy");

    // Look up local mapping to find user_id for the synthetic event.
    const { data: local } = await supabaseAdmin
      .from("subscriptions")
      .select("user_id, plan_id")
      .eq("lemon_squeezy_subscription_id", data.lsSubscriptionId)
      .maybeSingle();
    if (!local?.user_id) {
      throw new Error("Local subscription row missing — cannot resync without user_id");
    }

    const synthetic = {
      meta: { custom_data: { user_id: local.user_id, plan_id: local.plan_id ?? undefined } },
      data: lsSub,
    };
    const { dispatchLemonSqueezyEvent } = await import(
      "@/routes/api/public/webhooks/lemon-squeezy"
    );
    await dispatchLemonSqueezyEvent("subscription_updated", synthetic, supabaseAdmin);
    return { ok: true, status: lsSub?.attributes?.status };
  });

// ─── Manual per-user ops ──────────────────────────────────────────────────

export const findUserByEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { email: string }) => {
    if (!d?.email) throw new Error("email required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id, email, plan_status, account_status, plan_id")
      .ilike("email", data.email.trim())
      .maybeSingle();
    if (!profile) return { profile: null, subscription: null };
    const { data: sub } = await supabaseAdmin
      .from("subscriptions")
      .select("id, status, billing_status, payment_failed_at, lemon_squeezy_subscription_id, current_period_end")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return { profile, subscription: sub };
  });

export const adminSetSubscriptionState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string; action: "activate" | "suspend" | "expire" }) => {
    if (!d?.userId) throw new Error("userId required");
    if (!["activate", "suspend", "expire"].includes(d.action)) throw new Error("invalid action");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();
    const subUpdate: Record<string, any> = { updated_at: now };
    const profUpdate: Record<string, any> = {};
    if (data.action === "activate") {
      subUpdate.billing_status = "active";
      subUpdate.status = "active";
      subUpdate.payment_failed_at = null;
      profUpdate.plan_status = "active";
      profUpdate.account_status = "active";
    } else if (data.action === "suspend") {
      subUpdate.billing_status = "suspended";
      profUpdate.plan_status = "suspended";
      profUpdate.account_status = "suspended";
    } else {
      subUpdate.status = "expired";
      subUpdate.cancel_at_period_end = true;
      profUpdate.plan_status = "expired";
    }
    await (supabaseAdmin.from("subscriptions") as any).update(subUpdate).eq("user_id", data.userId);
    await (supabaseAdmin.from("profiles") as any).update(profUpdate).eq("id", data.userId);
    return { ok: true };
  });

export const resendLastInvoiceNotice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string }) => {
    if (!d?.userId) throw new Error("userId required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inv } = await supabaseAdmin
      .from("invoices")
      .select("plan_name, amount_lkr")
      .eq("user_id", data.userId)
      .order("billing_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    const { sendBillingNotice } = await import("@/lib/billing/notices.server");
    await sendBillingNotice(
      supabaseAdmin,
      data.userId,
      `✅ Payment received for ${inv?.plan_name ?? "your Memodrop plan"}. Daily lessons are live — see you on WhatsApp.`,
    );
    return { ok: true };
  });

// ─── Stuck subscriptions surface ──────────────────────────────────────────

export const listStuckSubscriptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const { data } = await supabaseAdmin
      .from("subscriptions")
      .select("id, user_id, billing_status, payment_failed_at, lemon_squeezy_subscription_id")
      .eq("billing_status", "past_due")
      .lte("payment_failed_at", cutoff)
      .order("payment_failed_at", { ascending: true });
    return data ?? [];
  });

// ─── Scenario simulator ───────────────────────────────────────────────────
//
// Builds a synthetic LS payload, signs it with the configured webhook secret,
// and POSTs it to our own webhook route so the real pipeline runs end-to-end.

async function signBody(body: string): Promise<string> {
  const { getActiveProviderConfig } = await import("@/lib/payments/provider-config.server");
  const cfg = await getActiveProviderConfig();
  const secret = cfg.webhook_secret;
  if (!secret) throw new Error("Active payment provider has no webhook secret configured");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function buildSubPayload(opts: {
  userId: string;
  planId?: string | null;
  status: string;
  subId: string;
  variantId?: string;
  updatedAt?: string;
}) {
  return {
    meta: { custom_data: { user_id: opts.userId, plan_id: opts.planId ?? undefined } },
    data: {
      id: opts.subId,
      type: "subscriptions",
      attributes: {
        status: opts.status,
        variant_id: opts.variantId ?? "1813392",
        customer_id: "999999",
        created_at: new Date().toISOString(),
        updated_at: opts.updatedAt ?? new Date().toISOString(),
        renews_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
        ends_at: null,
        cancelled: false,
        urls: { customer_portal: "https://example.test/portal" },
      },
    },
  };
}

type ScenarioStep = {
  eventName: string;
  body: any;
  expectStatus?: number;
  tamper?: "signature" | "payload";
  reuseEventId?: string;
};

async function runStep(originBase: string, step: ScenarioStep): Promise<{
  status: number;
  body: string;
  eventId: string;
}> {
  const bodyStr = JSON.stringify(step.body);
  let signature = await signBody(bodyStr);
  let sentBody = bodyStr;
  if (step.tamper === "signature") signature = "deadbeef".repeat(8);
  if (step.tamper === "payload") sentBody = bodyStr.replace(/"status":"[^"]+"/, '"status":"active"');

  const eventId =
    step.reuseEventId ?? `sim-${step.eventName}-${Math.random().toString(36).slice(2)}`;

  const res = await fetch(`${originBase}/api/public/webhooks/lemon-squeezy`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": signature,
      "x-event-name": step.eventName,
      "x-webhook-id": eventId,
    },
    body: sentBody,
  });
  return { status: res.status, body: await res.text(), eventId };
}

export const runWebhookScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    scenario:
      | "duplicate"
      | "out_of_order_expired_then_updated"
      | "past_due_then_recovered"
      | "invalid_signature"
      | "modified_payload";
    targetUserId: string;
    origin: string;
  }) => {
    if (!d?.scenario || !d?.targetUserId || !d?.origin) {
      throw new Error("scenario, targetUserId, origin required");
    }
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const subId = `sim-${data.targetUserId.slice(0, 8)}-${Date.now()}`;
    const results: { step: string; status: number; eventId: string }[] = [];

    const push = async (step: ScenarioStep, label: string) => {
      const r = await runStep(data.origin, step);
      results.push({ step: label, status: r.status, eventId: r.eventId });
    };

    if (data.scenario === "duplicate") {
      const reuseId = `sim-dup-${Date.now()}`;
      const body = buildSubPayload({ userId: data.targetUserId, subId, status: "active" });
      await push({ eventName: "subscription_created", body, reuseEventId: reuseId }, "send 1");
      await push({ eventName: "subscription_created", body, reuseEventId: reuseId }, "send 2 (dup)");
      await push({ eventName: "subscription_created", body, reuseEventId: reuseId }, "send 3 (dup)");
    } else if (data.scenario === "out_of_order_expired_then_updated") {
      const expired = buildSubPayload({
        userId: data.targetUserId, subId, status: "expired",
        updatedAt: new Date().toISOString(),
      });
      const olderUpdate = buildSubPayload({
        userId: data.targetUserId, subId, status: "active",
        updatedAt: new Date(Date.now() - 60_000).toISOString(),
      });
      await push({ eventName: "subscription_expired", body: expired }, "expired (newer)");
      await push({ eventName: "subscription_updated", body: olderUpdate }, "updated (older — should be ignored)");
    } else if (data.scenario === "past_due_then_recovered") {
      const failed = {
        meta: { custom_data: { user_id: data.targetUserId } },
        data: { id: `inv-${Date.now()}`, type: "subscription-invoices",
          attributes: { subscription_id: subId, status: "failed", total: 1000, created_at: new Date().toISOString(),
            urls: {} } },
      };
      const recovered = buildSubPayload({ userId: data.targetUserId, subId, status: "active" });
      await push({ eventName: "subscription_payment_failed", body: failed }, "payment_failed");
      await push({ eventName: "subscription_updated", body: recovered }, "recovered");
    } else if (data.scenario === "invalid_signature") {
      const body = buildSubPayload({ userId: data.targetUserId, subId, status: "active" });
      await push({ eventName: "subscription_created", body, tamper: "signature" }, "invalid_signature");
    } else if (data.scenario === "modified_payload") {
      const body = buildSubPayload({ userId: data.targetUserId, subId, status: "past_due" });
      await push({ eventName: "subscription_updated", body, tamper: "payload" }, "modified_payload");
    }

    return { ok: true, subId, results };
  });
