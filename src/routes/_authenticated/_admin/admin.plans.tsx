import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/_admin/admin/plans")({
  head: () => ({ meta: [{ title: "Plans — Memodrop admin" }] }),
  component: PlansPage,
});

type Plan = {
  id: string;
  plan_name: string;
  display_name: string;
  price_lkr: number;
  display_price_label: string | null;
  lemon_squeezy_variant_id: string | null;
  lemon_squeezy_product_id: string | null;
  max_uploads_per_month: number;
  max_flashcards_per_session: number;
  flashcard_poll_options: number[];
  time_gap_poll_options: string[];
  time_gap_randomisation_factor: number;
  max_words_to_ai: number;
  display_features: string[];
  highlight_plan: boolean;
  cta_text: string;
  is_active: boolean;
  is_free: boolean;
  sort_order: number;
};

const empty: Omit<Plan, "id"> = {
  plan_name: "",
  display_name: "",
  price_lkr: 0,
  display_price_label: null,
  lemon_squeezy_variant_id: null,
  lemon_squeezy_product_id: null,
  max_uploads_per_month: 10,
  max_flashcards_per_session: 20,
  flashcard_poll_options: [5, 10, 20],
  time_gap_poll_options: ["15 min", "30 min", "1 hour", "2 hours"],
  time_gap_randomisation_factor: 0.2,
  max_words_to_ai: 4000,
  display_features: [],
  highlight_plan: false,
  cta_text: "Get Started",
  is_active: true,
  is_free: false,
  sort_order: 1,
};

function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [creating, setCreating] = useState(false);

  async function load() {
    const { data } = await supabase.from("plans").select("*").order("sort_order");
    setPlans((data as unknown as Plan[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function save(p: Omit<Plan, "id"> & { id?: string }) {
    const payload = { ...p } as any;
    if (p.id) {
      const { error } = await supabase.from("plans").update(payload).eq("id", p.id);
      if (error) return toast.error(error.message);
      toast.success("Plan updated");
    } else {
      const { error } = await supabase.from("plans").insert(payload);
      if (error) return toast.error(error.message);
      toast.success("Plan created");
    }
    setEditing(null); setCreating(false); load();
  }

  async function remove(id: string) {
    if (!confirm("Delete this plan? Users on it will lose their assignment.")) return;
    const { error } = await supabase.from("plans").delete().eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Plan deleted"); load();
  }

  async function move(p: Plan, dir: -1 | 1) {
    const sorted = [...plans].sort((a, b) => a.sort_order - b.sort_order);
    const i = sorted.findIndex((x) => x.id === p.id);
    const j = i + dir;
    if (j < 0 || j >= sorted.length) return;
    const other = sorted[j];
    await Promise.all([
      supabase.from("plans").update({ sort_order: other.sort_order }).eq("id", p.id),
      supabase.from("plans").update({ sort_order: p.sort_order }).eq("id", other.id),
    ]);
    load();
  }

  return (
    <>
      <PageHeader
        title="Plans"
        description="Pricing tiers shown on the landing page and used to enforce limits."
        action={<Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" />New plan</Button>}
      />
      <div className="grid gap-4">
        {plans.map((p, i) => (
          <Card key={p.id} className="shadow-elegant">
            <CardHeader className="flex flex-row items-start justify-between space-y-0">
              <div>
                <CardTitle className="font-display text-xl">{p.display_name}{" "}
                  {p.highlight_plan && <Badge className="ml-2">Featured</Badge>}
                  {p.is_free && <Badge variant="secondary" className="ml-2">Free</Badge>}
                  {!p.is_active && <Badge variant="destructive" className="ml-2">Inactive</Badge>}
                </CardTitle>
                <div className="mt-1 text-sm text-muted-foreground">
                  LKR {Number(p.price_lkr).toLocaleString()} • {p.max_uploads_per_month}/mo uploads • up to {p.max_flashcards_per_session} flashcards
                </div>
                {!p.is_free && !p.lemon_squeezy_variant_id && (
                  <div className="mt-1 text-xs text-destructive">Missing Lemon Squeezy variant ID — checkout will fail.</div>
                )}
              </div>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" onClick={() => move(p, -1)} disabled={i === 0}><ArrowUp className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => move(p, 1)} disabled={i === plans.length - 1}><ArrowDown className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => remove(p.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              <div className="flex flex-wrap gap-2">
                {(p.display_features ?? []).map((f, k) => <Badge key={k} variant="outline">{f}</Badge>)}
              </div>
            </CardContent>
          </Card>
        ))}
        {plans.length === 0 && <div className="text-sm text-muted-foreground">No plans yet.</div>}
      </div>

      <PlanDialog
        open={creating || !!editing}
        onClose={() => { setCreating(false); setEditing(null); }}
        plan={editing ?? { ...empty, sort_order: plans.length + 1 }}
        onSave={save}
        isNew={creating}
      />
    </>
  );
}

function PlanDialog({ open, onClose, plan, onSave, isNew }: {
  open: boolean; onClose: () => void; plan: Plan | (Omit<Plan, "id"> & { id?: string }); onSave: (p: any) => void; isNew: boolean;
}) {
  const [form, setForm] = useState(plan);
  const [flashcardPollText, setFlashcardPollText] = useState((plan.flashcard_poll_options ?? []).join(", "));
  const [timeGapPollText, setTimeGapPollText] = useState((plan.time_gap_poll_options ?? []).join(", "));
  useEffect(() => {
    setForm(plan);
    setFlashcardPollText((plan.flashcard_poll_options ?? []).join(", "));
    setTimeGapPollText((plan.time_gap_poll_options ?? []).join(", "));
  }, [plan]);
  const set = (k: keyof typeof form, v: any) => setForm({ ...form, [k]: v });

  function handleSave() {
    const flashcardOpts = flashcardPollText
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    const timeGapOpts = timeGapPollText
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    onSave({ ...form, flashcard_poll_options: flashcardOpts, time_gap_poll_options: timeGapOpts });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{isNew ? "New plan" : `Edit ${form.display_name}`}</DialogTitle></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Internal name (slug)"><Input value={form.plan_name} onChange={(e) => set("plan_name", e.target.value)} placeholder="pro" /></Field>
          <Field label="Display name"><Input value={form.display_name} onChange={(e) => set("display_name", e.target.value)} placeholder="Pro" /></Field>
          <Field label="Price (LKR)"><Input type="number" value={form.price_lkr} onChange={(e) => set("price_lkr", Number(e.target.value))} /></Field>
          <Field label="Display price label"><Input value={form.display_price_label ?? ""} onChange={(e) => set("display_price_label", e.target.value || null)} placeholder="LKR 990 / mo" /></Field>
          <Field label="Uploads / month"><Input type="number" value={form.max_uploads_per_month} onChange={(e) => set("max_uploads_per_month", Number(e.target.value))} /></Field>
          <Field label="Max flashcards / session"><Input type="number" value={form.max_flashcards_per_session} onChange={(e) => set("max_flashcards_per_session", Number(e.target.value))} /></Field>
          <Field label="Max words sent to AI"><Input type="number" value={form.max_words_to_ai} onChange={(e) => set("max_words_to_ai", Number(e.target.value))} /></Field>
          <Field label="Time-gap randomisation (0–1)"><Input type="number" step="0.05" value={form.time_gap_randomisation_factor} onChange={(e) => set("time_gap_randomisation_factor", Number(e.target.value))} /></Field>
          <Field label="Flashcard poll options (comma)"><Input value={flashcardPollText} onChange={(e) => setFlashcardPollText(e.target.value)} placeholder="5, 10, 20" /></Field>
          <Field label="Time-gap poll options (comma)"><Input value={timeGapPollText} onChange={(e) => setTimeGapPollText(e.target.value)} placeholder="15 min, 30 min, 1 hour" /></Field>
          <Field label="CTA text"><Input value={form.cta_text} onChange={(e) => set("cta_text", e.target.value)} /></Field>
          <Field label="Sort order"><Input type="number" value={form.sort_order} onChange={(e) => set("sort_order", Number(e.target.value))} /></Field>
          <Field label="Lemon Squeezy product ID"><Input value={form.lemon_squeezy_product_id ?? ""} onChange={(e) => set("lemon_squeezy_product_id", e.target.value || null)} placeholder="123456" /></Field>
          <Field label="Lemon Squeezy variant ID"><Input value={form.lemon_squeezy_variant_id ?? ""} onChange={(e) => set("lemon_squeezy_variant_id", e.target.value || null)} placeholder="987654" /></Field>
          <div className="sm:col-span-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
            <strong>Heads up:</strong> <em>Price (LKR)</em> and <em>Display price label</em> are display-only — they change what the pricing page shows, not what Lemon Squeezy actually charges. To change the real price for new buyers, create a new variant in Lemon Squeezy at the new price and paste its ID into <em>Lemon Squeezy variant ID</em> above. Existing subscribers stay on their old variant until they switch plans.
          </div>
          <div className="sm:col-span-2"><Field label="Display features (one per line)">
            <Textarea rows={4} value={(form.display_features ?? []).join("\n")} onChange={(e) => set("display_features", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} />
          </Field></div>
          <Field label="Active"><Switch checked={form.is_active} onCheckedChange={(v) => set("is_active", v)} /></Field>
          <Field label="Free plan"><Switch checked={form.is_free} onCheckedChange={(v) => set("is_free", v)} /></Field>
          <Field label="Highlight"><Switch checked={form.highlight_plan} onCheckedChange={(v) => set("highlight_plan", v)} /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave}>{isNew ? "Create plan" : "Save changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs uppercase tracking-wider text-muted-foreground">{label}</Label>{children}</div>;
}
