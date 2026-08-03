import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { runPurgeNow } from "@/lib/api/admin-retention.functions";

export const Route = createFileRoute("/_authenticated/_admin/admin/retention")({
  head: () => ({ meta: [{ title: "Retention — Memodrop admin" }] }),
  component: RetentionPage,
});

type PurgeLog = {
  id: string;
  purge_run_at: string;
  purge_type: string;
  records_affected: number;
  triggered_by: string;
  metadata: any;
};

function RetentionPage() {
  const [markdownDays, setMarkdownDays] = useState<number>(30);
  const [sessionDays, setSessionDays] = useState<number>(30);
  const [logs, setLogs] = useState<PurgeLog[]>([]);
  const [running, setRunning] = useState(false);
  const purgeNow = useServerFn(runPurgeNow);

  async function load() {
    const [{ data: mdCfg }, { data: sessCfg }, { data: l }] = await Promise.all([
      supabase.from("config").select("value").eq("key", "markdown_retention_days").maybeSingle(),
      supabase.from("config").select("value").eq("key", "session_retention_days").maybeSingle(),
      supabase.from("data_purge_log").select("*").order("purge_run_at", { ascending: false }).limit(50),
    ]);
    const readNum = (v: any, d: number) => (typeof v === "number" ? v : Number(v ?? d));
    setMarkdownDays(readNum(mdCfg?.value, 30));
    setSessionDays(readNum(sessCfg?.value, 60));
    setLogs((l as PurgeLog[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function saveSettings() {
    const { error: e1 } = await supabase
      .from("config")
      .upsert({ key: "markdown_retention_days", value: markdownDays as any }, { onConflict: "key" });
    const { error: e2 } = await supabase
      .from("config")
      .upsert({ key: "session_retention_days", value: sessionDays as any }, { onConflict: "key" });
    if (e1 || e2) return toast.error((e1 ?? e2)!.message);
    toast.success("Retention settings updated");
  }

  async function handleRunPurge() {
    setRunning(true);
    try {
      const res = await purgeNow();
      toast.success(
        `Purge done — markdown: ${res.markdown_purged}, sessions: ${res.sessions_deleted}, PDFs: ${res.pdfs_removed + res.orphan_pdfs_removed}`,
      );
      load();
    } catch (err: any) {
      toast.error(err?.message ?? "Purge failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <PageHeader title="Retention" description="Old learning data is purged to protect users and keep the database lean." />
      <Card className="mb-6 shadow-elegant">
        <CardHeader><CardTitle>Settings</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
            <div className="space-y-1.5">
              <Label>Keep transcripts for (days)</Label>
              <Input
                type="number"
                min={1}
                value={markdownDays}
                onChange={(e) => setMarkdownDays(Number(e.target.value))}
              />
              <p className="text-xs text-muted-foreground">Stage A — NULLs full/truncated markdown but keeps the session row.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Delete finished sessions after (days)</Label>
              <Input
                type="number"
                min={1}
                value={sessionDays}
                onChange={(e) => setSessionDays(Number(e.target.value))}
              />
              <p className="text-xs text-muted-foreground">Stage B — hard-deletes completed / cancelled / failed sessions plus their cards, quizzes, deliveries, and PDFs. Default 60 days (2 months).</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={saveSettings}>Save settings</Button>
            <Button variant="outline" onClick={handleRunPurge} disabled={running}>
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span className={running ? "ml-2" : ""}>Run purge now</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-elegant">
        <CardHeader><CardTitle>Recent purges</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Records affected</TableHead>
                <TableHead>Details</TableHead>
                <TableHead>Trigger</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>{new Date(l.purge_run_at).toLocaleString()}</TableCell>
                  <TableCell>{l.purge_type}</TableCell>
                  <TableCell>{l.records_affected}</TableCell>
                  <TableCell className="max-w-xs text-xs text-muted-foreground">
                    {l.metadata ? Object.entries(l.metadata).map(([k, v]) => `${k}: ${v}`).join(", ") : "—"}
                  </TableCell>
                  <TableCell>{l.triggered_by}</TableCell>
                </TableRow>
              ))}
              {logs.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">No purges yet.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
