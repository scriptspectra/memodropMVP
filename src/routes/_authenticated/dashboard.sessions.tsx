import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/admin/page-header";
import { getSessionPdfUrl } from "@/lib/session-pdf.functions";
import { toast } from "sonner";
import { Download, Loader2 } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard/sessions")({
  head: () => ({ meta: [{ title: "Sessions — Memodrop" }] }),
  component: Sessions,
});

type SessionRow = {
  id: string; content_title: string | null; content_type: string;
  status: string; flashcard_count_requested: number | null; created_at: string;
};

function Sessions() {
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [q, setQ] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const fetchPdf = useServerFn(getSessionPdfUrl);

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      const { data } = await supabase.from("sessions")
        .select("id,content_title,content_type,status,flashcard_count_requested,created_at")
        .eq("user_id", u.user.id).order("created_at", { ascending: false });
      setRows((data as SessionRow[]) ?? []);
    })();
  }, []);

  const filtered = q.trim()
    ? rows.filter((r) => r.content_title?.toLowerCase().includes(q.toLowerCase()))
    : rows;

  async function downloadPdf(id: string) {
    setPendingId(id);
    try {
      const { url } = await fetchPdf({ data: { sessionId: id } });
      window.open(url, "_blank", "noopener");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to generate PDF");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <>
      <PageHeader title="Sessions" description="Every learning session you've started." />
      <div className="mb-4 max-w-sm">
        <Input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Card className="shadow-elegant">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Title</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Cards</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Started</TableHead>
              <TableHead className="text-right">Recap</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((s) => {
              const ready = s.status === "completed";
              const busy = pendingId === s.id;
              return (
                <TableRow key={s.id}>
                  <TableCell className="max-w-xs truncate">{s.content_title ?? "—"}</TableCell>
                  <TableCell><Badge variant="outline">{s.content_type}</Badge></TableCell>
                  <TableCell>{s.flashcard_count_requested ?? "—"}</TableCell>
                  <TableCell><Badge>{s.status}</Badge></TableCell>
                  <TableCell className="text-xs text-muted-foreground">{new Date(s.created_at).toLocaleString()}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!ready || busy}
                      onClick={() => downloadPdf(s.id)}
                      title={ready ? "Download recap PDF" : "Available once the session completes"}
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                      <span className="ml-1.5">PDF</span>
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
            {filtered.length === 0 && (
              <TableRow><TableCell colSpan={6} className="py-12 text-center text-sm text-muted-foreground">
                No sessions yet. Send your first video or PDF to the Memodrop WhatsApp bot.
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
