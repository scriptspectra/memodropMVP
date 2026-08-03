import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getSessionPdfUrl } from "@/lib/session-pdf.functions";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/_admin/admin/sessions")({
  head: () => ({ meta: [{ title: "Sessions — Memodrop admin" }] }),
  component: SessionsPage,
});

type Session = {
  id: string;
  user_id: string;
  content_type: string;
  content_title: string | null;
  status: string;
  flashcard_count_requested: number | null;
  created_at: string;
};

function SessionsPage() {
  const [rows, setRows] = useState<Session[]>([]);
  const [status, setStatus] = useState<string>("all");
  const [q, setQ] = useState("");
  const [pendingPdfId, setPendingPdfId] = useState<string | null>(null);
  const fetchPdf = useServerFn(getSessionPdfUrl);

  async function downloadPdf(id: string) {
    setPendingPdfId(id);
    try {
      const { url } = await fetchPdf({ data: { sessionId: id } });
      window.open(url, "_blank", "noopener");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to generate PDF");
    } finally {
      setPendingPdfId(null);
    }
  }

  async function load() {
    let query = supabase.from("sessions").select("id,user_id,content_type,content_title,status,flashcard_count_requested,created_at").order("created_at", { ascending: false }).limit(500);
    if (status !== "all") query = query.eq("status", status as any);
    const { data } = await query;
    setRows((data as Session[]) ?? []);
  }
  useEffect(() => { load(); }, [status]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return rows;
    return rows.filter((r) => r.content_title?.toLowerCase().includes(t));
  }, [q, rows]);

  async function update(id: string, patch: any) {
    const { error } = await supabase.from("sessions").update(patch).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Updated"); load();
  }

  return (
    <>
      <PageHeader title="Sessions" description="All learning sessions across users." />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input placeholder="Search title…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="processing">Processing</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="paused">Paused</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Card className="shadow-elegant">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Title</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Cards</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-xs truncate">{r.content_title ?? "—"}</TableCell>
                <TableCell><Badge variant="outline">{r.content_type}</Badge></TableCell>
                <TableCell>{r.flashcard_count_requested ?? "—"}</TableCell>
                <TableCell><Badge>{r.status}</Badge></TableCell>
                <TableCell className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</TableCell>
                <TableCell className="text-right space-x-1">
                  {r.status === "completed" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pendingPdfId === r.id}
                      onClick={() => downloadPdf(r.id)}
                      title="Download recap PDF"
                    >
                      {pendingPdfId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                      <span className="ml-1.5">PDF</span>
                    </Button>
                  )}
                  {r.status === "active" && <Button size="sm" variant="outline" onClick={() => update(r.id, { status: "paused" })}>Pause</Button>}
                  {r.status === "paused" && <Button size="sm" variant="outline" onClick={() => update(r.id, { status: "active" })}>Resume</Button>}
                  {!["completed", "cancelled"].includes(r.status) && (
                    <Button size="sm" variant="ghost" onClick={() => update(r.id, { status: "cancelled" })}>Cancel</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {filtered.length === 0 && <TableRow><TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">No sessions yet.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
