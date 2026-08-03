// Server-only helper: send a one-time welcome WhatsApp message after the user
// links their number to a Memodrop account. Best-effort — never throws.

import type { SupabaseClient } from "@supabase/supabase-js";

const WELCOME_TEXT =
  "👋 Welcome to *Memodrop*! Your number is connected.\n\n" +
  "To start a study set, send me a *YouTube link* or a *PDF*, or type *new*.\n\n" +
  "Useful commands: *pause*, *resume*, *cancel*, *help*.";

async function resolveSessionApiKey(
  admin: SupabaseClient,
  userId: string,
): Promise<string | null> {
  // Prefer the user's already-assigned sender if any.
  const { data: profile } = await admin
    .from("profiles")
    .select("assigned_wa_number_id")
    .eq("id", userId)
    .maybeSingle();

  if (profile?.assigned_wa_number_id) {
    const { data: wa } = await admin
      .from("whatsapp_numbers")
      .select("wasender_session_api_key")
      .eq("id", profile.assigned_wa_number_id)
      .maybeSingle();
    if (wa?.wasender_session_api_key) return wa.wasender_session_api_key as string;
  }

  // Fallback: pick a load-balanced active sender (number not yet assigned).
  const { data: nums } = await admin
    .from("whatsapp_numbers")
    .select("wasender_session_api_key, current_user_count, max_user_capacity, status")
    .eq("status", "active");
  const eligible = (nums ?? []).filter((n: any) => n.wasender_session_api_key);
  if (!eligible.length) return null;
  eligible.sort((a: any, b: any) => {
    const ra = (a.current_user_count ?? 0) / Math.max(1, a.max_user_capacity ?? 1);
    const rb = (b.current_user_count ?? 0) / Math.max(1, b.max_user_capacity ?? 1);
    return ra - rb;
  });
  return (eligible[0].wasender_session_api_key as string) ?? null;
}

export async function sendWhatsappWelcome(
  admin: SupabaseClient,
  userId: string,
  phone: string,
): Promise<void> {
  try {
    const to = phone.replace(/\D/g, "");
    if (!to) return;
    const sessionApiKey = await resolveSessionApiKey(admin, userId);
    if (!sessionApiKey) return;
    const { sendText } = await import("@/lib/wasender.server");
    await sendText({ sessionApiKey, to, text: WELCOME_TEXT });
    await admin.from("messages_log").insert({
      user_id: userId,
      direction: "outbound",
      recipient_number: to,
      message_type: "text",
      content_preview: WELCOME_TEXT.slice(0, 200),
    });
  } catch (err) {
    console.warn("[welcome] WhatsApp welcome failed", {
      userId,
      error: (err as Error)?.message,
    });
  }
}
