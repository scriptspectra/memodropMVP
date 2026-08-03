// Lemon Squeezy webhook handler.
// Signature is verified with HMAC-SHA256 against the raw body. We log every
// event for idempotency, only mark `processed_at` after dispatch succeeds, and
// return 5xx on failure so Lemon Squeezy retries until we succeed.
import { createFileRoute } from "@tanstack/react-router";
import { verifyWebhook } from "@/lib/lemonsqueezy.server";

const MAX_ATTEMPTS = 5;

type PlanStatus = "active" | "past_due" | "cancelled" | "suspended" | "expired";

// Explicit map; unknown statuses return null so we can reject rather than
// silently fall back to "active" (which previously masked bugs).
function mapLSStatus(s: string): PlanStatus | null {
  switch (s) {
    case "active":
    case "on_trial":
      return "active";
    case "past_due":
      return "past_due";
    case "paused":
      return "suspended";
    case "cancelled":
      return "cancelled";
    case "expired":
    case "unpaid":
      return "expired";
    default:
      return null;
  }
}

async function getFreePlanId(admin: any): Promise<string | null> {
  const { data } = await admin.from("plans").select("id").eq("is_free", true).limit(1).maybeSingle();
  return data?.id ?? null;
}

async function findPlanByVariant(_admin: any, variantId: string | number | null, configId: string | null) {
  if (!variantId) return null;
  const { findPlanByVariant: resolve } = await import("@/lib/payments/provider-config.server");
  // When the webhook predates any configured store (shouldn't happen post-migration)
  // we still pass the configId so the mapping lookup is scoped correctly.
  if (!configId) return null;
  return resolve(variantId, configId);
}

async function pauseActiveSessions(admin: any, userId: string) {
  try {
    await admin
      .from("delivery_schedule")
      .update({ status: "paused", updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("status", "pending");
  } catch (e) {
    console.warn("[ls webhook] pauseActiveSessions failed", (e as Error)?.message);
  }
}

async function handleSubscriptionUpsert(
  admin: any,
  eventName: string,
  data: any,
  custom: any,
  configId: string | null,
) {
  const attrs = data?.attributes ?? {};
  const subId = String(data?.id ?? "");
  const userId: string | undefined = custom?.user_id;
  if (!subId || !userId) {
    console.warn("[ls webhook] missing subscription id or custom.user_id", { subId, custom });
    return;
  }

  const variantId = attrs.variant_id ?? attrs.variant?.id ?? null;
  const customerId = String(attrs.customer_id ?? "");
  const status: string = attrs.status ?? "active";
  const mappedStatus = mapLSStatus(status);
  if (!mappedStatus) {
    // Unknown status — refuse rather than silently coerce.
    throw new Error(`Unknown Lemon Squeezy subscription status: ${status}`);
  }
  const cancelAtPeriodEnd: boolean = !!attrs.cancelled;
  const renewsAt: string | null = attrs.renews_at ?? null;
  const endsAt: string | null = attrs.ends_at ?? null;
  const createdAt: string | null = attrs.created_at ?? null;
  const portalUrl: string | null = attrs.urls?.customer_portal ?? null;
  const eventUpdatedAt: string | null = attrs.updated_at ?? null;

  let planId: string | null = custom?.plan_id ?? null;
  if (!planId) {
    const plan = await findPlanByVariant(admin, variantId, configId);
    planId = plan?.id ?? null;
  }

  const { data: prev } = await admin
    .from("subscriptions")
    .select("billing_status, payment_failed_at, status, updated_at, scheduled_plan_id, plan_id")
    .eq("lemon_squeezy_subscription_id", subId)
    .maybeSingle();

  // Out-of-order guard: if the stored row is newer than this event, skip.
  if (
    prev?.updated_at &&
    eventUpdatedAt &&
    new Date(eventUpdatedAt).getTime() < new Date(prev.updated_at).getTime()
  ) {
    console.log("[ls webhook] skipping out-of-order event", {
      subId,
      eventName,
      eventUpdatedAt,
      stored: prev.updated_at,
    });
    return;
  }

  // Do not reactivate a terminally-expired/cancelled sub from a stray
  // subscription_updated. Only explicit create/resume can revive it.
  const isReviveAttempt =
    prev?.status === "expired" || prev?.status === "cancelled";
  const isExplicitRevive =
    eventName === "subscription_created" ||
    eventName === "subscription_resumed" ||
    eventName === "subscription_unpaused";
  if (isReviveAttempt && !isExplicitRevive && mappedStatus === "active") {
    console.log("[ls webhook] refusing to revive terminal sub from", eventName, { subId });
    return;
  }

  let billingStatus: string = prev?.billing_status ?? "active";
  let paymentFailedAt: string | null = prev?.payment_failed_at ?? null;
  let enteredPastDue = false;
  let recoveredToActive = false;

  if (status === "past_due") {
    if (billingStatus !== "past_due") {
      billingStatus = "past_due";
      paymentFailedAt = new Date().toISOString();
      enteredPastDue = true;
    }
  } else if (status === "active" || status === "on_trial") {
    if (billingStatus !== "active") recoveredToActive = true;
    billingStatus = "active";
    paymentFailedAt = null;
  }

  // Clear any pending scheduled plan change once LS reports the new plan
  // (or any later plan that's different from what was scheduled).
  const clearScheduled =
    prev?.scheduled_plan_id &&
    planId &&
    (planId === prev.scheduled_plan_id || planId !== prev.plan_id);

  await admin.from("subscriptions").upsert(
    {
      user_id: userId,
      plan_id: planId,
      lemon_squeezy_subscription_id: subId,
      lemon_squeezy_customer_id: customerId,
      lemon_squeezy_variant_id: variantId ? String(variantId) : null,
      status,
      billing_status: billingStatus,
      payment_failed_at: paymentFailedAt,
      current_period_start: createdAt,
      current_period_end: endsAt ?? renewsAt,
      cancel_at_period_end: cancelAtPeriodEnd,
      portal_url: portalUrl,
      environment: "live",
      updated_at: new Date().toISOString(),
      ...(configId ? { payment_provider_config_id: configId } : {}),
      ...(clearScheduled ? { scheduled_plan_id: null, scheduled_change_at: null } : {}),
    },
    { onConflict: "lemon_squeezy_subscription_id" },
  );

  const profileUpdate: Record<string, any> = {
    lemon_squeezy_customer_id: customerId,
    lemon_squeezy_subscription_id: subId,
    plan_status: mappedStatus,
  };
  if (planId && (mappedStatus === "active" || mappedStatus === "past_due")) {
    profileUpdate.plan_id = planId;
  }
  if (recoveredToActive) profileUpdate.account_status = "active";
  await admin.from("profiles").update(profileUpdate).eq("id", userId);

  if (enteredPastDue) {
    const { sendBillingNotice, pastDueNoticeText } = await import("@/lib/billing/notices.server");
    await sendBillingNotice(admin, userId, pastDueNoticeText(portalUrl));
  }
}

async function handleSubscriptionExpired(admin: any, data: any, custom: any) {
  const subId = String(data?.id ?? "");
  const userId: string | undefined = custom?.user_id;
  await admin
    .from("subscriptions")
    .update({ status: "expired", cancel_at_period_end: true, updated_at: new Date().toISOString() })
    .eq("lemon_squeezy_subscription_id", subId);

  if (!userId) return;
  const freePlanId = await getFreePlanId(admin);
  const update: Record<string, any> = { plan_status: "expired" };
  if (freePlanId) update.plan_id = freePlanId;
  await admin.from("profiles").update(update).eq("id", userId);
  await pauseActiveSessions(admin, userId);

  const { sendBillingNotice } = await import("@/lib/billing/notices.server");
  await sendBillingNotice(
    admin,
    userId,
    "🚫 Your Memodrop subscription has expired. Reactivate any time from your billing dashboard to resume daily lessons.",
  );
}

async function handleSubscriptionPaymentFailed(admin: any, data: any, custom: any) {
  const subId = String(data?.attributes?.subscription_id ?? data?.id ?? "");
  const userId: string | undefined = custom?.user_id;
  if (!subId || !userId) return;

  await admin
    .from("subscriptions")
    .update({
      billing_status: "past_due",
      payment_failed_at: new Date().toISOString(),
      status: "past_due",
      updated_at: new Date().toISOString(),
    })
    .eq("lemon_squeezy_subscription_id", subId);

  await admin.from("profiles").update({ plan_status: "past_due" }).eq("id", userId);

  const { sendBillingNotice, pastDueNoticeText, getPortalUrlForUser } = await import("@/lib/billing/notices.server");
  const portalUrl = await getPortalUrlForUser(admin, userId);
  await sendBillingNotice(admin, userId, pastDueNoticeText(portalUrl));
}

async function handlePaymentSuccess(admin: any, data: any, custom: any) {
  const attrs = data?.attributes ?? {};
  const userId: string | undefined = custom?.user_id;
  if (!userId) return;

  const subId = String(attrs.subscription_id ?? "");
  const invoiceId = String(data?.id ?? "");
  const amountCents: number = Number(attrs.total ?? attrs.subtotal ?? 0);
  const amount = amountCents / 100;
  const invoiceUrl: string | null = attrs.urls?.invoice_url ?? null;
  const billingDate: string = attrs.created_at ?? new Date().toISOString();
  const statusFormatted: string = attrs.status_formatted ?? attrs.status ?? "Paid";

  let planName: string | null = null;
  const planId: string | null = custom?.plan_id ?? null;
  if (planId) {
    const { data: p } = await admin.from("plans").select("display_name").eq("id", planId).maybeSingle();
    planName = p?.display_name ?? null;
  }

  await admin.from("invoices").upsert(
    {
      user_id: userId,
      lemon_squeezy_invoice_id: invoiceId,
      amount_lkr: amount,
      plan_name: planName,
      billing_date: billingDate,
      invoice_url: invoiceUrl,
      status: statusFormatted,
    },
    { onConflict: "lemon_squeezy_invoice_id" },
  );

  if (subId) {
    const { data: prevSub } = await admin
      .from("subscriptions")
      .select("id, user_id, billing_status")
      .eq("lemon_squeezy_subscription_id", subId)
      .maybeSingle();
    if (prevSub && prevSub.billing_status === "past_due") {
      await admin
        .from("subscriptions")
        .update({
          billing_status: "active",
          payment_failed_at: null,
          status: "active",
          updated_at: new Date().toISOString(),
        })
        .eq("id", prevSub.id);
      await admin
        .from("profiles")
        .update({ plan_status: "active", account_status: "active" })
        .eq("id", prevSub.user_id);
    }
  }

  // Notify user on WhatsApp with invoice link
  try {
    const { sendBillingNotice } = await import("@/lib/billing/notices.server");
    const planLabel = planName ?? "your Memodrop plan";
    const lines = [
      `🎉 Payment received! Your ${planLabel} subscription is active.`,
    ];
    if (invoiceUrl) lines.push(`📄 Download your invoice: ${invoiceUrl}`);
    await sendBillingNotice(admin, userId, lines.join("\n"));
  } catch (err) {
    console.error("[ls webhook] payment_success WhatsApp notice failed", err);
  }
}

async function handleOrderCreated(admin: any, data: any, custom: any) {
  const attrs = data?.attributes ?? {};
  const userId: string | undefined = custom?.user_id;
  if (!userId) return;

  const orderId = String(data?.id ?? "");
  const amount = Number(attrs.total ?? 0) / 100;
  const invoiceUrl: string | null = attrs.urls?.receipt ?? null;
  const billingDate: string = attrs.created_at ?? new Date().toISOString();
  const statusFormatted = "Order receipt";

  let planName: string | null = attrs.first_order_item?.product_name ?? null;
  const planId: string | null = custom?.plan_id ?? null;
  if (planId) {
    const { data: p } = await admin.from("plans").select("display_name").eq("id", planId).maybeSingle();
    if (p?.display_name) planName = p.display_name;
  }

  await admin.from("invoices").upsert(
    {
      user_id: userId,
      lemon_squeezy_invoice_id: orderId,
      amount_lkr: amount,
      plan_name: planName,
      billing_date: billingDate,
      invoice_url: invoiceUrl,
      status: statusFormatted,
    },
    { onConflict: "lemon_squeezy_invoice_id" },
  );

  const { sendBillingNotice } = await import("@/lib/billing/notices.server");
  const lines = [
    `🎉 Payment received! Your ${planName ?? "Memodrop plan"} subscription is active.`,
    `Daily lessons are live — see you on WhatsApp.`,
  ];
  if (invoiceUrl) lines.push(`📄 Order receipt: ${invoiceUrl}`);
  await sendBillingNotice(admin, userId, lines.join("\n"));
}

export async function dispatchLemonSqueezyEvent(
  eventName: string,
  event: any,
  admin: any,
  configId: string | null = null,
) {
  const data = event?.data;
  const custom = event?.meta?.custom_data ?? {};
  // Prefer the config id signalled by checkout custom_data; fall back to the
  // signature-matched configId so old-store events keep their provenance.
  const effectiveConfigId: string | null = custom?.payment_provider_config_id ?? configId ?? null;
  switch (eventName) {
    case "subscription_created":
    case "subscription_updated":
    case "subscription_resumed":
    case "subscription_unpaused":
    case "subscription_paused":
    case "subscription_cancelled":
      await handleSubscriptionUpsert(admin, eventName, data, custom, effectiveConfigId);
      break;
    case "subscription_expired":
      await handleSubscriptionExpired(admin, data, custom);
      break;
    case "subscription_payment_failed":
      await handleSubscriptionPaymentFailed(admin, data, custom);
      break;
    case "subscription_payment_success":
    case "subscription_payment_recovered":
      await handlePaymentSuccess(admin, data, custom);
      break;
    case "order_created":
      await handleOrderCreated(admin, data, custom);
      break;
    default:
      console.log("[ls webhook] unhandled event", eventName);
  }
}

export const Route = createFileRoute("/api/public/webhooks/lemon-squeezy")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let eventName = "";
        let effectiveEventId = "";
        let admin: any = null;
        try {
          // Load every configured store secret so events from BOTH the old
          // store and the newly active store keep being accepted after a
          // store switch. We need admin access for that — load it first.
          const mod = await import("@/integrations/supabase/client.server");
          admin = mod.supabaseAdmin;
          const { getAllProviderConfigs } = await import("@/lib/payments/provider-config.server");
          const configs = await getAllProviderConfigs();

          const verified = await verifyWebhook(request, configs);
          eventName = verified.eventName;
          const { event, eventId, matchedConfig } = verified;

          effectiveEventId = eventId || `${eventName}:${event?.data?.id ?? ""}`;

          // Idempotency: insert the event row; on conflict bump attempts and
          // read processed_at. If processed_at is set we ack immediately.
          const { data: existing } = await admin
            .from("webhook_events")
            .select("processed_at, attempts")
            .eq("provider", "lemon_squeezy")
            .eq("event_id", effectiveEventId)
            .maybeSingle();

          if (existing?.processed_at) {
            return Response.json({ received: true, duplicate: true });
          }

          if (existing) {
            await admin
              .from("webhook_events")
              .update({ attempts: (existing.attempts ?? 0) + 1 })
              .eq("provider", "lemon_squeezy")
              .eq("event_id", effectiveEventId);
            if ((existing.attempts ?? 0) + 1 > MAX_ATTEMPTS) {
              // Stop retry storms; alert and ack so LS gives up.
              await admin.from("admin_alerts").insert({
                kind: "billing_webhook",
                severity: "error",
                message: `Webhook ${eventName} exceeded ${MAX_ATTEMPTS} attempts`,
                context: { event_id: effectiveEventId, attempts: existing.attempts + 1 },
              }).catch(() => {});
              return Response.json({ received: true, abandoned: true });
            }
          } else {
            const { error: insErr } = await admin.from("webhook_events").insert({
              provider: "lemon_squeezy",
              event_id: effectiveEventId,
              event_name: eventName,
              payload: event,
              attempts: 1,
            });
            if (insErr && (insErr as any).code !== "23505") {
              console.error("[ls webhook] log insert failed", insErr);
            }
          }

          await dispatchLemonSqueezyEvent(eventName, event, admin, matchedConfig.id);

          await admin
            .from("webhook_events")
            .update({ processed_at: new Date().toISOString(), last_error: null })
            .eq("provider", "lemon_squeezy")
            .eq("event_id", effectiveEventId);

          return Response.json({ received: true });
        } catch (e) {
          const msg = (e as Error)?.message ?? String(e);
          console.error("[ls webhook] error", { eventName, eventId: effectiveEventId, error: msg });

          // Signature failures and other pre-dispatch validation errors are
          // 401 — don't ask LS to retry an unauthenticated request. We use the
          // message text now that admin is loaded before verifyWebhook (we
          // need it to read configured stores).
          if (/signature|missing|webhook secret/i.test(msg) && !effectiveEventId) {
            return new Response("Invalid webhook", { status: 401 });
          }

          if (admin && effectiveEventId) {
            await admin
              .from("webhook_events")
              .update({ last_error: msg.slice(0, 1000) })
              .eq("provider", "lemon_squeezy")
              .eq("event_id", effectiveEventId)
              .catch(() => {});
            await admin.from("admin_alerts").insert({
              kind: "billing_webhook",
              severity: "warning",
              message: `Webhook ${eventName || "?"} failed`,
              context: { event_id: effectiveEventId, error: msg.slice(0, 500) },
            }).catch(() => {});
          }

          // 5xx → LS retries.
          return new Response("Webhook error", { status: 500 });
        }
      },
    },
  },
});
