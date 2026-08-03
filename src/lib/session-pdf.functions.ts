// Server function that returns a short-lived signed URL for a session recap PDF.
// Builds and uploads the PDF on demand if it doesn't yet exist in storage.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getSessionPdfUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionId: string }) => {
    if (!input?.sessionId || typeof input.sessionId !== "string") {
      throw new Error("sessionId is required");
    }
    return input;
  })
  .handler(async ({ data, context }) => {
    // RLS-scoped: verify caller can see the session (owner or admin).
    const { data: row, error } = await context.supabase
      .from("sessions")
      .select("id, user_id")
      .eq("id", data.sessionId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Not found");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ensureSessionPdfUploaded } = await import("@/lib/session-pdf.server");

    const { storagePath, fileName } = await ensureSessionPdfUploaded(row.id as string);

    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from("session-pdfs")
      .createSignedUrl(storagePath, 300, { download: fileName });
    if (signErr || !signed?.signedUrl) {
      throw new Error(signErr?.message || "Failed to create signed URL");
    }
    return { url: signed.signedUrl, fileName };
  });
