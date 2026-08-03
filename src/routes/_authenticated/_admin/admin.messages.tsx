import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/_admin/admin/messages")({
  head: () => ({ meta: [{ title: "Message templates — Memodrop admin" }] }),
  component: MessagesPage,
});

type ConfigRow = { key: string; value: any; description: string | null };

const PLACEHOLDERS: Record<string, string[]> = {
  welcome_message_template: ["{name}"],
  content_limit_template: ["{percent}", "{ending_quote}"],
  upgrade_prompt_template: ["{name}", "{plan_name}", "{upgrade_url}"],
  plan_activated_template: ["{name}", "{plan_name}"],
  plan_expiry_warning_template: ["{name}", "{plan_name}", "{days_left}"],
  payment_reminder_1_template: ["{name}", "{plan_name}", "{billing_url}"],
  payment_reminder_2_template: ["{name}", "{plan_name}", "{billing_url}"],
  wa_migration_template: ["{name}", "{new_number}"],
};

function MessagesPage() {
  const [rows, setRows] = useState<ConfigRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  async function load() {
    const { data } = await supabase.from("config").select("*").like("key", "%_template").order("key");
    setRows((data as ConfigRow[]) ?? []);
    const d: Record<string, string> = {};
    (data as ConfigRow[] | null)?.forEach((r) => { d[r.key] = stringValue(r.value); });
    setDrafts(d);
  }
  useEffect(() => { load(); }, []);

  function stringValue(v: any): string {
    if (typeof v === "string") return v;
    return JSON.stringify(v, null, 2);
  }

  async function save(key: string) {
    const v = drafts[key] ?? "";
    const { error } = await supabase.from("config").update({ value: v }).eq("key", key);
    if (error) return toast.error(error.message);
    toast.success("Template saved");
  }

  return (
    <>
      <PageHeader title="Message templates" description="Sent through WhatsApp. Use {variables} below." />
      <div className="grid gap-4">
        {rows.map((r) => (
          <Card key={r.key} className="shadow-elegant">
            <CardHeader>
              <CardTitle className="text-base">
                {labelOf(r.key)}
                {r.description && <span className="ml-2 text-xs font-normal text-muted-foreground">— {r.description}</span>}
              </CardTitle>
              <div className="flex flex-wrap gap-1">
                {(PLACEHOLDERS[r.key] ?? []).map((p) => <Badge key={p} variant="outline" className="font-mono text-xs">{p}</Badge>)}
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <Textarea
                  rows={8}
                  className="font-mono text-sm"
                  value={drafts[r.key] ?? ""}
                  onChange={(e) => setDrafts({ ...drafts, [r.key]: e.target.value })}
                />
                <WhatsAppPreview body={drafts[r.key] ?? ""} />
              </div>
              <div className="mt-3 flex justify-end">
                <Button onClick={() => save(r.key)}>Save</Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}

function labelOf(key: string) {
  return key.replace(/_template$/, "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function WhatsAppPreview({ body }: { body: string }) {
  return (
    <div className="rounded-lg bg-[oklch(0.93_0.04_140)] p-3 dark:bg-[oklch(0.22_0.02_140)]">
      <div className="ml-auto max-w-[90%] rounded-2xl rounded-br-sm bg-[oklch(0.88_0.08_150)] px-3 py-2 text-sm text-foreground shadow-sm dark:bg-[oklch(0.36_0.08_150)]">
        <pre className="whitespace-pre-wrap font-sans">{body || <span className="text-muted-foreground">(empty)</span>}</pre>
      </div>
    </div>
  );
}
