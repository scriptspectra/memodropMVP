import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/_admin/admin/faqs")({
  head: () => ({ meta: [{ title: "FAQs — Memodrop admin" }] }),
  component: FaqsPage,
});

type Faq = { id: string; question_pattern: string; answer: string; priority: number; is_active: boolean };
const empty: Omit<Faq, "id"> = { question_pattern: "", answer: "", priority: 0, is_active: true };

function FaqsPage() {
  const [rows, setRows] = useState<Faq[]>([]);
  const [editing, setEditing] = useState<Faq | null>(null);
  const [creating, setCreating] = useState(false);

  async function load() {
    const { data } = await supabase.from("faqs").select("*").order("priority", { ascending: false });
    setRows((data as Faq[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function save(f: any) {
    const op = f.id
      ? supabase.from("faqs").update(f).eq("id", f.id)
      : supabase.from("faqs").insert(f);
    const { error } = await op;
    if (error) return toast.error(error.message);
    toast.success(f.id ? "FAQ updated" : "FAQ added");
    setEditing(null); setCreating(false); load();
  }
  async function remove(id: string) {
    if (!confirm("Delete FAQ?")) return;
    const { error } = await supabase.from("faqs").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Deleted"); load();
  }

  return (
    <>
      <PageHeader
        title="FAQs"
        description="Used both on the landing page and by the AI assistant on WhatsApp."
        action={<Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" />New FAQ</Button>}
      />
      <div className="grid gap-3">
        {rows.map((f) => (
          <Card key={f.id} className="p-4 shadow-elegant">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <div className="font-medium">{f.question_pattern}</div>
                  <Badge variant="outline">priority {f.priority}</Badge>
                  {!f.is_active && <Badge variant="destructive">hidden</Badge>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{f.answer}</p>
              </div>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" onClick={() => setEditing(f)}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => remove(f.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          </Card>
        ))}
        {rows.length === 0 && <div className="text-sm text-muted-foreground">No FAQs yet.</div>}
      </div>

      <FaqDialog
        open={creating || !!editing}
        onClose={() => { setCreating(false); setEditing(null); }}
        row={editing ?? empty}
        onSave={save}
        isNew={creating}
      />
    </>
  );
}

function FaqDialog({ open, onClose, row, onSave, isNew }: { open: boolean; onClose: () => void; row: any; onSave: (r: any) => void; isNew: boolean }) {
  const [f, setF] = useState(row);
  useEffect(() => setF(row), [row]);
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{isNew ? "New FAQ" : "Edit FAQ"}</DialogTitle></DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5"><Label>Question / keyword pattern</Label><Input value={f.question_pattern} onChange={(e) => set("question_pattern", e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Answer</Label><Textarea rows={6} value={f.answer} onChange={(e) => set("answer", e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Priority</Label><Input type="number" value={f.priority} onChange={(e) => set("priority", Number(e.target.value))} /></div>
            <div className="flex items-end gap-2"><Switch checked={f.is_active} onCheckedChange={(v) => set("is_active", v)} /><Label className="mb-1">Active</Label></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(f)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
