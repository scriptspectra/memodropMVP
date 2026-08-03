// Shared helper to deliver a session's recap PDF over WhatsApp with the
// standard recall-keyword restart tip. Used by both the daily
// session-cleanup cron and the bot's cancel flow.
//
// Fails soft: any error is logged and the helper returns false so callers
// can continue without blocking their reply to the user.

export async function deliverRecapAndRestartTip(sessionId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { sendDocument } = await import("@/lib/wasender.server");
  const { ensureSessionPdfUploaded } = await import("@/lib/session-pdf.server");

  try {
    const { data: sess } = await supabaseAdmin
      .from("sessions")
      .select("id, user_id, content_title, recall_name")
      .eq("id", sessionId)
      .maybeSingle();
    if (!sess?.user_id) return false;

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("whatsapp_number, assigned_wa_number_id")
      .eq("id", sess.user_id)
      .maybeSingle();
    if (!profile?.whatsapp_number || !profile.assigned_wa_number_id) return false;

    const { data: wa } = await supabaseAdmin
      .from("whatsapp_numbers")
      .select("wasender_session_api_key")
      .eq("id", profile.assigned_wa_number_id)
      .maybeSingle();
    if (!wa?.wasender_session_api_key) return false;

    const { storagePath, fileName } = await ensureSessionPdfUploaded(sessionId);
    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from("session-pdfs")
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7, { download: fileName });
    if (signErr || !signed?.signedUrl) {
      console.warn("[session-recap] sign pdf failed", signErr);
      return false;
    }

    const title = (sess.content_title as string | null) || "your session";
    const recallName = (sess.recall_name as string | null) ?? null;
    const restartTip = recallName
      ? `\n\n♻️ Send *${recallName}* anytime to restart this set at a new pace.`
      : "";

    await sendDocument({
      sessionApiKey: wa.wasender_session_api_key,
      to: profile.whatsapp_number.replace(/\D/g, ""),
      documentUrl: signed.signedUrl,
      fileName,
      text: `Your Memodrop recap — ${title}${restartTip}`,
    });
    return true;
  } catch (err) {
    console.warn("[session-recap] deliver failed", err);
    return false;
  }
}
