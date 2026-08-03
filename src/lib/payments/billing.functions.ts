import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type StartCheckoutResult = {
  checkoutUrl: string;
};

function isCurrentSubscription(sub: any): boolean {
  if (!sub) return false;
  if (["active", "on_trial", "trialing", "past_due"].includes(sub.status)) return true;
  return (
    (sub.status === "cancelled" || sub.status === "canceled") &&
    !!sub.current_period_end &&
    new Date(sub.current_period_end).getTime() > Date.now()
  );
}

async function getActiveSubscription(supabase: any, userId: string) {
  const { data } = await supabase
    .from("subscriptions")
    .select(
      "id, plan_id, lemon_squeezy_subscription_id, lemon_squeezy_customer_id, lemon_squeezy_variant_id, status, current_period_start, current_period_end, cancel_at_period_end, scheduled_plan_id, scheduled_change_at, portal_url, created_at, plans(price_lkr)",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  const current = ((data ?? []) as any[]).filter(isCurrentSubscription);
  current.sort((a, b) => {
    const priceDiff = Number(b.plans?.price_lkr ?? 0) - Number(a.plans?.price_lkr ?? 0);
    if (priceDiff !== 0) return priceDiff;
    return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
  });
  return current[0] ?? null;
}

async function hasCurrentSubscriptionForPlan(supabase: any, userId: string, planId: string) {
  const { data } = await supabase
    .from("subscriptions")
    .select("id, status, current_period_end")
    .eq("user_id", userId)
    .eq("plan_id", planId)
    .order("created_at", { ascending: false });
  return ((data ?? []) as any[]).some(isCurrentSubscription);
}

/**
 * Validates the user (signed in, WhatsApp-verified, not already on this plan),
 * creates a Lemon Squeezy hosted checkout, and returns its URL. The frontend
 * redirects the browser to that URL.
 */
export const startCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { planId: string; origin?: string }) => {
    if (!data?.planId || typeof data.planId !== "string") throw new Error("planId required");
    return data;
  })
  .handler(async ({ data, context }): Promise<StartCheckoutResult> => {
    const { supabase, userId } = context;

    const planRes = await supabase
      .from("plans")
      .select("id, display_name, is_active, is_free")
      .eq("id", data.planId)
      .maybeSingle();
    const plan = planRes.data as any;
    if (planRes.error) throw new Error(planRes.error.message);
    if (!plan) throw new Error("Plan not found");
    if (!plan.is_active) throw new Error("Plan is not active");
    if (plan.is_free) throw new Error("Free plan is not purchasable");

    if (await hasCurrentSubscriptionForPlan(supabase, userId, plan.id)) {
      throw new Error("You are already subscribed to this tier for the current billing cycle.");
    }

    const profileRes = await supabase
      .from("profiles")
      .select("email, whatsapp_verified")
      .eq("id", userId)
      .maybeSingle();
    const profile = profileRes.data as any;
    if (!profile?.whatsapp_verified) {
      throw new Error("Please verify your WhatsApp number before subscribing.");
    }

    const { getActiveProviderConfig, getProductMapping } = await import(
      "@/lib/payments/provider-config.server"
    );
    const config = await getActiveProviderConfig();
    const mapping = await getProductMapping(plan.id, config.id);
    if (!mapping?.variantId) {
      throw new Error(
        `Plan "${plan.display_name}" is not mapped to a variant in the active store. Configure it in Superadmin → Payments.`,
      );
    }

    const { createCheckout } = await import("@/lib/lemonsqueezy.server");
    const origin = data.origin?.replace(/\/$/, "") || "";
    const redirectUrl = `${origin}/dashboard/billing?checkout=success`;
    const { url } = await createCheckout(config, {
      variantId: mapping.variantId,
      email: profile?.email ?? null,
      redirectUrl,
      custom: {
        user_id: userId,
        plan_id: plan.id,
        payment_provider_config_id: config.id,
      },
    });
    return { checkoutUrl: url };
  });

/**
 * Changes an existing Lemon Squeezy subscription to a different paid plan.
 * Upgrades invoice immediately; downgrades take effect at the next renewal.
 */
export const changeSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { planId: string }) => {
    if (!data?.planId) throw new Error("planId required");
    return data;
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const sub = await getActiveSubscription(supabase, userId);
    if (!sub) throw new Error("No active subscription found — use checkout instead.");

    if (sub.cancel_at_period_end) {
      throw new Error(
        "Your subscription is scheduled to cancel. Resume it from the customer portal before changing plans.",
      );
    }

    const targetRes = await supabase
      .from("plans")
      .select("id, price_lkr, display_name, is_free")
      .eq("id", data.planId)
      .maybeSingle();
    const target = targetRes.data as any;
    if (!target) throw new Error("Plan not found");
    if (target.is_free) throw new Error("Use cancel to move to the free plan.");
    if (sub.plan_id === target.id)
      throw new Error("You are already subscribed to this tier for the current billing cycle.");
    if (sub.scheduled_plan_id === target.id)
      throw new Error("This plan change is already scheduled for your next renewal.");

    const currentRes = await supabase
      .from("plans")
      .select("price_lkr")
      .eq("id", sub.plan_id)
      .maybeSingle();
    const isUpgrade = Number(target.price_lkr) > Number((currentRes.data as any)?.price_lkr ?? 0);

    const { resolveConfigForSubscriptionRow } = await import(
      "@/lib/payments/provider-config-helpers.server"
    );
    const { getProductMapping } = await import("@/lib/payments/provider-config.server");
    const cfg = await resolveConfigForSubscriptionRow(sub.id);
    const mapping = await getProductMapping(target.id, cfg.id);
    if (!mapping?.variantId) {
      throw new Error(
        `"${target.display_name}" is not mapped to a variant in your current store. Please contact support.`,
      );
    }

    const { updateSubscription } = await import("@/lib/lemonsqueezy.server");
    try {
      await updateSubscription(cfg, sub.lemon_squeezy_subscription_id, {
        variant_id: mapping.variantId,
        invoice_immediately: isUpgrade,
        disable_prorations: !isUpgrade,
      });
    } catch (e: any) {
      console.error("[changeSubscription] LS update failed", e?.message);
      throw new Error(e?.message ?? "Could not change subscription");
    }

    // Track scheduled downgrades so the UI can show "Downgrade to X on Y".
    // Upgrades take effect immediately, so clear any prior scheduled change.
    await supabase
      .from("subscriptions")
      .update({
        scheduled_plan_id: isUpgrade ? null : target.id,
        scheduled_change_at: isUpgrade ? null : sub.current_period_end,
        updated_at: new Date().toISOString(),
      })
      .eq("id", sub.id);

    return { direction: isUpgrade ? "upgrade" : "downgrade", planDisplayName: target.display_name };
  });

/**
 * Cancels the current subscription at the end of the billing cycle.
 * Lemon Squeezy keeps the subscription active until ends_at; the webhook
 * confirms the change.
 */
export const cancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const sub = await getActiveSubscription(supabase, userId);
    if (!sub) throw new Error("No subscription found");
    if (sub.cancel_at_period_end) return { alreadyScheduled: true, endsAt: sub.current_period_end };

    const { cancelSubscriptionLS } = await import("@/lib/lemonsqueezy.server");
    const { resolveConfigForSubscriptionRow } = await import(
      "@/lib/payments/provider-config-helpers.server"
    );
    const cfg = await resolveConfigForSubscriptionRow(sub.id);
    try {
      await cancelSubscriptionLS(cfg, sub.lemon_squeezy_subscription_id);
    } catch (e: any) {
      console.error("[cancelSubscription] LS cancel failed", e?.message);
      throw new Error(e?.message ?? "Could not cancel subscription");
    }

    await supabase
      .from("subscriptions")
      .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
      .eq("id", sub.id);

    return { alreadyScheduled: false, endsAt: sub.current_period_end };
  });

/**
 * Returns the Lemon Squeezy customer-portal URL for the current subscription.
 * LS provides a per-subscription portal URL on the subscription object.
 */
export const getCustomerPortalUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ url: string }> => {
    const { supabase, userId } = context;
    const sub = await getActiveSubscription(supabase, userId);
    if (!sub) throw new Error("No subscription found");

    if (sub.portal_url) return { url: sub.portal_url };

    const { getSubscription } = await import("@/lib/lemonsqueezy.server");
    const { resolveConfigForSubscriptionRow } = await import(
      "@/lib/payments/provider-config-helpers.server"
    );
    const cfg = await resolveConfigForSubscriptionRow(sub.id);
    const lsSub = await getSubscription(cfg, sub.lemon_squeezy_subscription_id);
    const url =
      lsSub?.attributes?.urls?.customer_portal ??
      lsSub?.attributes?.urls?.update_payment_method ??
      null;
    if (!url) throw new Error("Portal URL unavailable");

    await supabase
      .from("subscriptions")
      .update({ portal_url: url, updated_at: new Date().toISOString() })
      .eq("id", sub.id);
    return { url };
  });

export type BillingSummary = {
  plan: {
    id: string; plan_name: string; display_name: string; price_lkr: number;
    max_uploads_per_month: number; is_free: boolean;
  } | null;
  subscription: {
    id: string; status: string; cancel_at_period_end: boolean;
    current_period_start: string | null; current_period_end: string | null;
    billing_cycle: "monthly" | "yearly" | null;
    scheduled_plan_id: string | null;
    scheduled_plan_name: string | null;
    scheduled_change_at: string | null;
  } | null;
  uploads_used: number;
  uploads_allowed: number;
};

export const getBillingSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BillingSummary> => {
    const { supabase, userId } = context;

    let plan: BillingSummary["plan"] = null;
    const sub = await getActiveSubscription(supabase, userId);

    // Source of truth for "current plan" is profiles.plan_id (kept in sync by
    // the LS webhook and handle_new_user). The subscription row is only used
    // for renewal metadata (status, period_end, cancel_at_period_end, etc.).
    // Falling back to sub.plan_id alone caused the UI to show "Free" whenever
    // the subscriptions row was missing/stale even though the profile was paid.
    const { data: profileRow } = await supabase
      .from("profiles")
      .select("plan_id")
      .eq("id", userId)
      .maybeSingle();
    const effectivePlanId = (profileRow as any)?.plan_id ?? sub?.plan_id ?? null;
    if (effectivePlanId) {
      const planRes = await supabase
        .from("plans")
        .select("id, plan_name, display_name, price_lkr, max_uploads_per_month, is_free")
        .eq("id", effectivePlanId)
        .maybeSingle();
      plan = (planRes.data as any) ?? null;
    }

    let scheduledPlanName: string | null = null;
    if (sub?.scheduled_plan_id) {
      const { data: sp } = await supabase
        .from("plans")
        .select("display_name")
        .eq("id", sub.scheduled_plan_id)
        .maybeSingle();
      scheduledPlanName = (sp as any)?.display_name ?? null;
    }

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const { count } = await supabase
      .from("sessions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", monthStart);

    return {
      plan,
      subscription: sub ? {
        id: sub.id,
        status: sub.status,
        cancel_at_period_end: sub.cancel_at_period_end,
        current_period_start: sub.current_period_start,
        current_period_end: sub.current_period_end,
        billing_cycle: deriveCycle(sub.current_period_start, sub.current_period_end),
        scheduled_plan_id: sub.scheduled_plan_id ?? null,
        scheduled_plan_name: scheduledPlanName,
        scheduled_change_at: sub.scheduled_change_at ?? null,
      } : null,
      uploads_used: count ?? 0,
      uploads_allowed: plan?.max_uploads_per_month ?? 0,
    };
  });

function deriveCycle(start: string | null, end: string | null): "monthly" | "yearly" | null {
  if (!start || !end) return null;
  const days = (new Date(end).getTime() - new Date(start).getTime()) / 86_400_000;
  if (days > 200) return "yearly";
  if (days > 0) return "monthly";
  return null;
}

export type InvoiceRow = {
  id: string;
  amount_lkr: number;
  plan_name: string | null;
  billing_date: string | null;
  invoice_url: string | null;
  status: string | null;
  downloadable: boolean;
};

export const listInvoices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InvoiceRow[]> => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("invoices")
      .select("id, amount_lkr, plan_name, billing_date, invoice_url, status")
      .eq("user_id", userId)
      .order("billing_date", { ascending: false });
    if (error) throw new Error(error.message);
    const rows = ((data as any[]) ?? []).map((invoice) => ({
      ...invoice,
      downloadable: !!invoice.invoice_url && String(invoice.invoice_url).includes("/subscription-invoice/"),
    }));
    // Hide an "Order receipt" row when a matching subscription-invoice row exists
    // within ±5 min (same purchase) — the PDF row is the better receipt to show.
    const subInvoiceTimes = rows
      .filter((r) => r.downloadable && r.billing_date)
      .map((r) => new Date(r.billing_date as string).getTime());
    return rows.filter((r) => {
      if (r.status !== "Order receipt" || !r.billing_date) return true;
      const t = new Date(r.billing_date).getTime();
      return !subInvoiceTimes.some((st) => Math.abs(st - t) <= 5 * 60 * 1000);
    });
  });

/**
 * Fetches the PDF for a user's invoice straight from Lemon Squeezy and
 * returns its bytes as base64 so the browser can save it directly without
 * a redirect to the LS hosted receipt page.
 */
export const downloadInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { invoiceId: string }) => {
    if (!data?.invoiceId) throw new Error("invoiceId required");
    return data;
  })
  .handler(async ({ data, context }): Promise<{ base64: string; contentType: string; filename: string }> => {
    const { supabase, userId } = context;
    const { data: inv, error } = await supabase
      .from("invoices")
      .select("id, lemon_squeezy_invoice_id, invoice_url, billing_date, plan_name")
      .eq("id", data.invoiceId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = inv as any;
    if (!row?.lemon_squeezy_invoice_id) throw new Error("Invoice not available for download");

    if (row.invoice_url && !String(row.invoice_url).includes("/subscription-invoice/")) {
      const { data: matchingSubscriptionInvoice } = await supabase
        .from("invoices")
        .select("lemon_squeezy_invoice_id, invoice_url")
        .eq("user_id", userId)
        .neq("id", data.invoiceId)
        .ilike("invoice_url", "%/subscription-invoice/%")
        .gte("billing_date", new Date(new Date(row.billing_date ?? Date.now()).getTime() - 5 * 60 * 1000).toISOString())
        .lte("billing_date", new Date(new Date(row.billing_date ?? Date.now()).getTime() + 5 * 60 * 1000).toISOString())
        .order("billing_date", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (matchingSubscriptionInvoice) {
        row.lemon_squeezy_invoice_id = (matchingSubscriptionInvoice as any).lemon_squeezy_invoice_id;
        row.invoice_url = (matchingSubscriptionInvoice as any).invoice_url;
      } else {
        throw new Error("This receipt is not a PDF invoice yet. Please use the subscription invoice row below.");
      }
    }

    const { fetchInvoicePdfBase64 } = await import("@/lib/lemonsqueezy.server");
    const { resolveConfigForInvoice } = await import("@/lib/payments/provider-config-helpers.server");
    const cfg = await resolveConfigForInvoice(row.lemon_squeezy_invoice_id);
    const { base64, contentType } = await fetchInvoicePdfBase64(cfg, row.lemon_squeezy_invoice_id, row.invoice_url);

    const dateStr = row.billing_date
      ? new Date(row.billing_date).toISOString().slice(0, 10)
      : "invoice";
    const planSlug = (row.plan_name ?? "memodrop").toString().toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const filename = `memodrop-${planSlug}-${dateStr}.pdf`;
    return { base64, contentType, filename };
  });
