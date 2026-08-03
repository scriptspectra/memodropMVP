import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { linkPasswordFn } from "@/lib/auth/identity.functions";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Phone, UserRound } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard/onboarding")({
  head: () => ({ meta: [{ title: "Welcome — Memodrop" }] }),
  component: Onboarding,
});

const SYNTHETIC_RE = /^wa_\d+@whatsapp\.memodrop\.local$/i;

type Mode = "loading" | "link-wa" | "complete-profile" | "done";

function Onboarding() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("loading");

  // Decide which onboarding step to show
  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      const isSynthetic = SYNTHETIC_RE.test(u.user.email ?? "");
      const { data: p } = await supabase
        .from("profiles")
        .select("whatsapp_number,whatsapp_verified,name")
        .eq("id", u.user.id)
        .maybeSingle();

      if (isSynthetic) {
        // WA-primary account → ask for name (and optional real email)
        setMode("complete-profile");
        return;
      }
      if (p?.whatsapp_number && p?.whatsapp_verified) {
        navigate({ to: "/dashboard" });
        return;
      }
      setMode("link-wa");
    })();
  }, [navigate]);

  if (mode === "loading") {
    return <div className="mx-auto max-w-lg p-10 text-center text-muted-foreground">Loading…</div>;
  }
  if (mode === "complete-profile") {
    return <CompleteProfile onDone={() => navigate({ to: "/dashboard" })} />;
  }
  return <LinkWhatsApp onDone={() => navigate({ to: "/dashboard" })} onSkip={() => navigate({ to: "/dashboard" })} />;
}

/* ---------------- Complete profile (for new WhatsApp-primary users) ----------------- */

function CompleteProfile({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const linkPassword = useServerFn(linkPasswordFn);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      toast.error("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Not signed in");
      // Save name on the profile.
      await supabase.from("profiles").update({ name: name.trim() }).eq("id", u.user.id);
      // Link real email + password (replaces the synthetic wa_* email).
      const res = await linkPassword({ data: { email: email.trim(), password } });
      if (!(res as any).ok) {
        toast.error((res as any).message ?? "Could not link email.");
        return;
      }
      toast.success("Welcome to Memodrop!");
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save profile");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <Card className="shadow-elegant">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground">
            <UserRound className="h-6 w-6" />
          </div>
          <CardTitle className="font-display text-2xl">Finish setting up your account</CardTitle>
          <CardDescription>Add an email and password so you can also sign in without WhatsApp.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={save}>
            <div>
              <Label htmlFor="name">Your name</Label>
              <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" />
            </div>
            <div>
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" />
              <p className="mt-1 text-xs text-muted-foreground">Used as an alternative sign-in alongside your WhatsApp number.</p>
            </div>
            <Button type="submit" className="w-full" disabled={busy || !name.trim() || !email.trim() || password.length < 8}>
              {busy ? "Saving…" : "Continue"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------------- Link WhatsApp (for email/password users) ----------------- */

function LinkWhatsApp({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function authHeaders() {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Sign in required");
    return { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  }

  async function request() {
    setBusy(true);
    try {
      const res = await fetch("/api/public/auth/whatsapp/request-otp", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ phone, purpose: "link" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message ?? "Could not send code");
        return;
      }
      toast.success("Code sent on WhatsApp");
      setStep("code");
      setResendIn(60);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    try {
      const res = await fetch("/api/public/auth/whatsapp/verify-otp", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ phone, code, purpose: "link" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message ?? "Verification failed");
        return;
      }
      toast.success("WhatsApp linked!");
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <Card className="shadow-elegant">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground">
            <Phone className="h-6 w-6" />
          </div>
          <CardTitle className="font-display text-2xl">Connect your WhatsApp</CardTitle>
          <CardDescription>Memodrop delivers your lessons on WhatsApp. Link your number to get started.</CardDescription>
        </CardHeader>
        <CardContent>
          {step === "phone" ? (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); request(); }}>
              <div>
                <Label htmlFor="phone">WhatsApp number</Label>
                <Input id="phone" type="tel" placeholder="+94771234567" required value={phone} onChange={(e) => setPhone(e.target.value)} />
                <p className="mt-1 text-xs text-muted-foreground">Include country code (e.g. +94 for Sri Lanka).</p>
              </div>
              <Button type="submit" className="w-full" disabled={busy || !phone}>
                {busy ? "Sending…" : "Send verification code"}
              </Button>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); verify(); }}>
              <div>
                <Label htmlFor="code">6-digit code</Label>
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                <p className="mt-1 text-xs text-muted-foreground">Sent to {phone} on WhatsApp.</p>
              </div>
              <Button type="submit" className="w-full" disabled={busy || code.length !== 6}>
                {busy ? "Verifying…" : "Verify & link"}
              </Button>
              <div className="flex items-center justify-between text-xs">
                <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => { setStep("phone"); setCode(""); }}>
                  Change number
                </button>
                <button type="button" disabled={resendIn > 0 || busy} className="text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50" onClick={request}>
                  {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
                </button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
