// Shared retention purge logic used by both the daily cron
// (`/api/public/hooks/data-purge`) and the "Run purge now" admin button
// (`runPurgeNow` server function).
//
// Runs three stages, each logged separately in `data_purge_log`:
//   A. markdown_30day  — NULL out transcripts on old sessions (keeps the row
//                        for dedupe/history).
//   B. sessions_full   — hard-delete sessions in a terminal state older than
//                        `session_retention_days`. FK cascade drops flashcards,
//                        quizzes, and delivery_schedule. PDFs in the
//                        `session-pdfs` bucket are removed in the same pass.
//   C. orphan_pdfs     — sweep any PDFs whose session no longer exists.
//
// Dedupe policy: dedupe is best-effort and bounded by retention. Once a
// session is Stage-B purged, the next upload of the same content triggers a
// full generation and counts as an upload. This is intentional.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

type Trigger = { triggered_by: "auto" | "manual"; triggered_by_user?: string | null };

async function readRetentionDays(key: string, fallback: number): Promise<number> {
  const { data } = await supabaseAdmin
    .from("config")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  const raw = data?.value as unknown;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

async function logPurge(
  purge_type: string,
  records_affected: number,
  trigger: Trigger,
  metadata: Record<string, unknown> | null,
) {
  await supabaseAdmin.from("data_purge_log").insert({
    purge_type,
    records_affected,
    triggered_by: trigger.triggered_by,
    triggered_by_user: trigger.triggered_by_user ?? null,
    metadata: metadata as any,
  } as any);
}

export type PurgeSummary = {
  ok: true;
  markdown_purged: number;
  sessions_deleted: number;
  pdfs_removed: number;
  orphan_pdfs_removed: number;
  markdown_retention_days: number;
  session_retention_days: number;
};

export async function runFullPurge(trigger: Trigger): Promise<PurgeSummary> {
  const markdownDays = await readRetentionDays("markdown_retention_days", 30);
  const sessionDays = await readRetentionDays("session_retention_days", 30);

  // -------- Stage A: markdown null-out --------------------------------------
  const markdownCutoff = new Date(Date.now() - markdownDays * 86_400_000).toISOString();
  const { data: markdownPurged, error: mdErr } = await supabaseAdmin
    .from("sessions")
    .update({
      transcript_full: null,
      transcript_truncated: null,
      markdown_purged_at: new Date().toISOString(),
    })
    .lt("created_at", markdownCutoff)
    .is("markdown_purged_at", null)
    .select("id");
  if (mdErr) throw mdErr;
  const markdown_purged = markdownPurged?.length ?? 0;
  await logPurge("markdown_30day", markdown_purged, trigger, {
    retention_days: markdownDays,
  });

  // -------- Stage B: hard-delete terminal sessions --------------------------
  const sessionCutoff = new Date(Date.now() - sessionDays * 86_400_000).toISOString();
  const { data: doomed } = await supabaseAdmin
    .from("sessions")
    .select("id, user_id, completed_at, created_at")
    .in("status", ["completed", "cancelled", "failed"])
    .or(
      `and(completed_at.not.is.null,completed_at.lt.${sessionCutoff}),` +
        `and(completed_at.is.null,created_at.lt.${sessionCutoff})`,
    );

  const doomedIds = (doomed ?? []).map((s: any) => s.id as string);
  let sessions_deleted = 0;
  let pdfs_removed = 0;
  let flashcards_removed = 0;
  let quizzes_removed = 0;
  let deliveries_removed = 0;

  if (doomedIds.length) {
    // Pre-count children so we can log accurately (cascade won't return them).
    const [{ count: fCount }, { count: qCount }, { count: dCount }] = await Promise.all([
      supabaseAdmin.from("flashcards").select("id", { count: "exact", head: true }).in("session_id", doomedIds),
      supabaseAdmin.from("quizzes").select("id", { count: "exact", head: true }).in("session_id", doomedIds),
      supabaseAdmin.from("delivery_schedule").select("id", { count: "exact", head: true }).in("session_id", doomedIds),
    ]);
    flashcards_removed = fCount ?? 0;
    quizzes_removed = qCount ?? 0;
    deliveries_removed = dCount ?? 0;

    // Remove PDFs first — path is `${user_id}/${session_id}.pdf`.
    const paths = (doomed ?? [])
      .filter((s: any) => s.user_id)
      .map((s: any) => `${s.user_id}/${s.id}.pdf`);
    if (paths.length) {
      // Batch to keep single-request payloads reasonable.
      const chunk = 500;
      for (let i = 0; i < paths.length; i += chunk) {
        const slice = paths.slice(i, i + chunk);
        const { data: removed, error: rmErr } = await supabaseAdmin.storage
          .from("session-pdfs")
          .remove(slice);
        if (rmErr) {
          console.warn("[purge] pdf remove failed", rmErr);
        } else {
          pdfs_removed += removed?.length ?? 0;
        }
      }
    }

    // Delete session rows in chunks (cascade drops children).
    const chunk = 200;
    for (let i = 0; i < doomedIds.length; i += chunk) {
      const slice = doomedIds.slice(i, i + chunk);
      const { data: del, error: dErr } = await supabaseAdmin
        .from("sessions")
        .delete()
        .in("id", slice)
        .select("id");
      if (dErr) throw dErr;
      sessions_deleted += del?.length ?? 0;
    }
  }

  await logPurge("sessions_full", sessions_deleted, trigger, {
    retention_days: sessionDays,
    flashcards_removed,
    quizzes_removed,
    deliveries_removed,
    pdfs_removed,
  });

  // -------- Stage C: orphan PDF sweep ---------------------------------------
  // List bucket by user folder and drop any object whose session row is gone.
  let orphan_pdfs_removed = 0;
  try {
    const { data: userFolders } = await supabaseAdmin.storage
      .from("session-pdfs")
      .list("", { limit: 1000 });

    const orphanPaths: string[] = [];
    for (const folder of userFolders ?? []) {
      if (!folder.name) continue;
      const { data: files } = await supabaseAdmin.storage
        .from("session-pdfs")
        .list(folder.name, { limit: 1000 });
      const sessionIds = (files ?? [])
        .map((f) => f.name?.replace(/\.pdf$/i, ""))
        .filter((n): n is string => !!n);
      if (!sessionIds.length) continue;
      const { data: existing } = await supabaseAdmin
        .from("sessions")
        .select("id")
        .in("id", sessionIds);
      const existingSet = new Set((existing ?? []).map((r: any) => r.id));
      for (const sid of sessionIds) {
        if (!existingSet.has(sid)) orphanPaths.push(`${folder.name}/${sid}.pdf`);
      }
    }
    if (orphanPaths.length) {
      const chunk = 500;
      for (let i = 0; i < orphanPaths.length; i += chunk) {
        const { data: removed, error } = await supabaseAdmin.storage
          .from("session-pdfs")
          .remove(orphanPaths.slice(i, i + chunk));
        if (error) console.warn("[purge] orphan pdf remove failed", error);
        else orphan_pdfs_removed += removed?.length ?? 0;
      }
    }
  } catch (err) {
    console.warn("[purge] orphan scan failed", err);
  }
  await logPurge("orphan_pdfs", orphan_pdfs_removed, trigger, null);

  return {
    ok: true,
    markdown_purged,
    sessions_deleted,
    pdfs_removed,
    orphan_pdfs_removed,
    markdown_retention_days: markdownDays,
    session_retention_days: sessionDays,
  };
}
