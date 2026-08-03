// Server-only helper: best-effort WhatsApp notice to the subscriber's
// assigned WaSender number. Never throws — billing webhooks must always
// succeed even if WhatsApp delivery fails.

type Admin = any;

async function getWhatsappContext(
  admin: Admin,
  userId: string,
): Promise<{ phone: string; sessionApiKey: string } | null> {
  const { data: profile } = await admin
    .from("profiles")
    .select("whatsapp_number, assigned_wa_number_id")
    .eq("id", userId)
    .maybeSingle();
  if (!profile?.whatsapp_number || !profile.assigned_wa_number_id) return null;
  const { data: wa } = await admin
    .from("whatsapp_numbers")
    .select("wasender_session_api_key")
    .eq("id", profile.assigned_wa_number_id)
    .maybeSingle();
  if (!wa?.wasender_session_api_key) return null;
  return {
    phone: profile.whatsapp_number.replace(/\D/g, ""),
    sessionApiKey: wa.wasender_session_api_key,
  };
}

export async function sendBillingNotice(
  admin: Admin,
  userId: string,
  text: string,
): Promise<void> {
  try {
    const ctx = await getWhatsappContext(admin, userId);
    if (!ctx) return;
    const { sendText } = await import("@/lib/wasender.server");
    await sendText({ sessionApiKey: ctx.sessionApiKey, to: ctx.phone, text });
    await admin.from("messages_log").insert({
      user_id: userId,
      direction: "outbound",
      recipient_number: ctx.phone,
      message_type: "text",
      content_preview: text.slice(0, 200),
    });
  } catch (err) {
    console.warn("[billing] WhatsApp notice failed", { userId, error: (err as Error)?.message });
  }
}

export function pastDueNoticeText(portalUrl: string | null): string {
  const link = portalUrl ? `\n\nUpdate your card: ${portalUrl}` : "";
  return (
    "⚠️ Memodrop payment failed.\n\n" +
    "We couldn't charge your card. You have 48 hours to update it before " +
    "your daily flashcards and quizzes are paused." +
    link
  );
}

export function suspensionNoticeText(portalUrl: string | null): string {
  const link = portalUrl ? `\n\nReactivate: ${portalUrl}` : "";
  return (
    "🚫 Memodrop subscription suspended.\n\n" +
    "Your 48-hour grace window has ended and we still couldn't charge your " +
    "card. Deliveries are paused until you update your payment method." +
    link
  );
}

/** Returns a Lemon Squeezy customer-portal URL for the user's subscription. */
export async function getPortalUrlForUser(
  admin: Admin,
  userId: string,
): Promise<string | null> {
  try {
    const { data: sub } = await admin
      .from("subscriptions")
      .select("lemon_squeezy_subscription_id, portal_url")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sub?.portal_url) return sub.portal_url;
    if (!sub?.lemon_squeezy_subscription_id) return null;
    const { getSubscription } = await import("@/lib/lemonsqueezy.server");
    const { resolveConfigForSubscription } = await import("@/lib/payments/provider-config-helpers.server");
    const cfg = await resolveConfigForSubscription(sub.lemon_squeezy_subscription_id);
    const lsSub = await getSubscription(cfg, sub.lemon_squeezy_subscription_id);
    return (
      lsSub?.attributes?.urls?.customer_portal ??
      lsSub?.attributes?.urls?.update_payment_method ??
      null
    );
  } catch (err) {
    console.warn("[billing] portal URL fetch failed", { userId, error: (err as Error)?.message });
    return null;
  }
}
