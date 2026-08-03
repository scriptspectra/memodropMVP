import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { lovable } from "@/integrations/lovable";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/admin/page-header";
import { setTheme, type Theme } from "@/lib/theme";
import { toast } from "sonner";
import {
  getLinkedIdentitiesFn,
  linkPasswordFn,
} from "@/lib/auth/identity.functions";

export const Route = createFileRoute("/_authenticated/dashboard/settings")({
  head: () => ({ meta: [{ title: "Settings — Memodrop" }] }),
  component: Settings,
});

type Profile = {
  name: string | null;
  email: string | null;
  whatsapp_number: string | null;
  whatsapp_verified: boolean | null;
  theme_preference: string | null;
};

type Linked = Awaited<ReturnType<typeof getLinkedIdentitiesFn>>;

function Settings() {
  const [p, setP] = useState<Profile | null>(null);
  const [linked, setLinked] = useState<Linked | null>(null);
  const [saving, setSaving] = useState(false);
  const getLinked = useServerFn(getLinkedIdentitiesFn);
  const linkPassword = useServerFn(linkPasswordFn);

  // password modal
  const [pwOpen, setPwOpen] = useState(false);
  const [pwEmail, setPwEmail] = useState("");
  const [pwPassword, setPwPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);

  // whatsapp modal
  const [waOpen, setWaOpen] = useState(false);
  const [waPhone, setWaPhone] = useState("");
  const [waCode, setWaCode] = useState("");
  const [waStep, setWaStep] = useState<"phone" | "code">("phone");
  const [waBusy, setWaBusy] = useState(false);

  async function load() {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    const { data } = await supabase.from("profiles")
      .select("name,email,whatsapp_number,whatsapp_verified,theme_preference")
      .eq("id", u.user.id).maybeSingle();
    setP(data as Profile | null);
    try {
      const li = await getLinked();
      setLinked(li);
    } catch { /* ignore */ }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveProfile() {
    if (!p) return;
    setSaving(true);
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    const { error } = await supabase.from("profiles").update({
      name: p.name, theme_preference: p.theme_preference ?? "light",
    }).eq("id", u.user.id);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success("Saved");
  }

  function onThemeChange(v: string) {
    setP(p ? { ...p, theme_preference: v } : p);
    setTheme(v as Theme);
  }

  async function submitPassword() {
    setPwBusy(true);
    try {
      const res = await linkPassword({ data: { email: pwEmail, password: pwPassword } });
      if (!(res as any).ok) {
        toast.error((res as any).message ?? "Could not save.");
        return;
      }
      toast.success("Email & password set");
      setPwOpen(false); setPwEmail(""); setPwPassword("");
      await load();
    } finally { setPwBusy(false); }
  }

  async function connectGoogle() {
    const r = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin + "/dashboard/settings",
    });
    if (r.error) toast.error("Google connection failed");
  }

  async function waRequest() {
    setWaBusy(true);
    try {
      const { data: s } = await supabase.auth.getSession();
      const token = s.session?.access_token;
      if (!token) { toast.error("Sign in required"); return; }
      const res = await fetch("/api/public/auth/whatsapp/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ phone: waPhone, purpose: "link" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(body?.message ?? "Could not send code"); return; }
      toast.success("Code sent on WhatsApp");
      setWaStep("code");
    } finally { setWaBusy(false); }
  }

  async function waVerify() {
    setWaBusy(true);
    try {
      const { data: s } = await supabase.auth.getSession();
      const token = s.session?.access_token;
      if (!token) { toast.error("Sign in required"); return; }
      const res = await fetch("/api/public/auth/whatsapp/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ phone: waPhone, code: waCode, purpose: "link" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(body?.message ?? "Verification failed"); return; }
      toast.success("WhatsApp linked");
      setWaOpen(false); setWaPhone(""); setWaCode(""); setWaStep("phone");
      await load();
    } finally { setWaBusy(false); }
  }

  if (!p) return <div className="text-sm text-muted-foreground">Loading…</div>;

  return (
    <>
      <PageHeader title="Settings" description="Personal info and preferences." />

      <Card className="mb-6 shadow-elegant">
        <CardHeader><CardTitle className="text-base">Profile</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>Name</Label><Input value={p.name ?? ""} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>Email</Label><Input value={linked?.email_is_synthetic ? "(not set)" : (p.email ?? "")} disabled /></div>
          <div className="sm:col-span-2 flex justify-end">
            <Button onClick={saveProfile} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6 shadow-elegant">
        <CardHeader><CardTitle className="text-base">Linked accounts</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <Row
            title="Email & password"
            value={linked?.has_password ? linked.email ?? "" : "Not set"}
            actionLabel={linked?.has_password ? null : "Add email & password"}
            onAction={() => { setPwEmail(""); setPwPassword(""); setPwOpen(true); }}
          />
          <Row
            title="Google"
            value={linked?.google_id ? (linked.google_email ?? "Connected") : "Not connected"}
            actionLabel={linked?.google_id ? null : "Connect Google"}
            onAction={connectGoogle}
          />
          <Row
            title="WhatsApp"
            value={linked?.whatsapp_number ? `${linked.whatsapp_number}${linked.whatsapp_verified ? " ✓" : ""}` : "Not linked"}
            actionLabel={linked?.whatsapp_number ? "Change number" : "Link WhatsApp"}
            onAction={() => { setWaPhone(""); setWaCode(""); setWaStep("phone"); setWaOpen(true); }}
          />
        </CardContent>
      </Card>

      <Card className="shadow-elegant">
        <CardHeader><CardTitle className="text-base">Appearance</CardTitle></CardHeader>
        <CardContent>
          <div className="max-w-xs space-y-1.5">
            <Label>Theme</Label>
            <Select value={p.theme_preference ?? "light"} onValueChange={onThemeChange}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
                <SelectItem value="system">Match system</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Dialog open={pwOpen} onOpenChange={setPwOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add email & password</DialogTitle>
            <DialogDescription>You'll be able to sign in with this email in addition to WhatsApp / Google.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>Email</Label><Input type="email" value={pwEmail} onChange={(e) => setPwEmail(e.target.value)} /></div>
            <div><Label>Password</Label><Input type="password" minLength={8} value={pwPassword} onChange={(e) => setPwPassword(e.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPwOpen(false)}>Cancel</Button>
            <Button onClick={submitPassword} disabled={pwBusy || !pwEmail || pwPassword.length < 8}>
              {pwBusy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={waOpen} onOpenChange={setWaOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link WhatsApp</DialogTitle>
            <DialogDescription>We'll send a 6-digit code to your WhatsApp.</DialogDescription>
          </DialogHeader>
          {waStep === "phone" ? (
            <div className="space-y-3">
              <div><Label>WhatsApp number</Label>
                <Input type="tel" placeholder="+94771234567" value={waPhone} onChange={(e) => setWaPhone(e.target.value)} />
                <p className="mt-1 text-xs text-muted-foreground">Include country code.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div><Label>6-digit code</Label>
                <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={waCode}
                  onChange={(e) => setWaCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                <p className="mt-1 text-xs text-muted-foreground">Sent to {waPhone}.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setWaOpen(false)}>Cancel</Button>
            {waStep === "phone" ? (
              <Button onClick={waRequest} disabled={waBusy || !waPhone}>
                {waBusy ? "Sending…" : "Send code"}
              </Button>
            ) : (
              <Button onClick={waVerify} disabled={waBusy || waCode.length !== 6}>
                {waBusy ? "Verifying…" : "Verify & link"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({
  title, value, actionLabel, onAction,
}: { title: string; value: string; actionLabel: string | null; onAction: () => void }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border p-3">
      <div>
        <div className="text-sm font-medium">{title}</div>
        <div className="text-sm text-muted-foreground">{value}</div>
      </div>
      {actionLabel ? (
        <Button variant="outline" size="sm" onClick={onAction}>{actionLabel}</Button>
      ) : (
        <span className="text-xs text-muted-foreground">Linked</span>
      )}
    </div>
  );
}
