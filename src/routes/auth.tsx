import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { recordSessionLifetime } from "@/lib/auth/session-lifetime";

export const Route = createFileRoute("/auth")({
  head: () => ({ meta: [{ title: "Sign in — Memodrop" }, { name: "description", content: "Sign in to Memodrop." }] }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup" | "whatsapp">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);

  // WhatsApp state
  const [waPhone, setWaPhone] = useState("");
  const [waCode, setWaCode] = useState("");
  const [waStep, setWaStep] = useState<"phone" | "code">("phone");
  const [waResendIn, setWaResendIn] = useState(0);

  // If already signed in, bounce to dashboard
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/dashboard" });
    });
  }, [navigate]);

  // Surface a friendly message if the server revoked the session.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const reason = params.get("reason");
    if (!reason) return;
    const msg: Record<string, string> = {
      account_suspended: "Your account has been suspended. Contact support.",
      account_disabled: "Your account is disabled. Contact support.",
      account_deleted: "This account has been deleted.",
      subscription_cancelled: "Your subscription was cancelled. Please re-subscribe to continue.",
      subscription_suspended: "Your subscription is suspended. Please update billing.",
      subscription_past_due_expired: "Your payment is past due. Please update billing to restore access.",
      session_expired: "You've been signed out for inactivity. Sign in again or check 'Remember me' to stay signed in for 30 days.",
    };
    toast.error(msg[reason] ?? "Your session was ended. Please sign in again.");
    // Clean the URL so reloads don't re-toast.
    window.history.replaceState({}, "", "/auth");
  }, []);

  // Resend cooldown ticker
  useEffect(() => {
    if (waResendIn <= 0) return;
    const t = setTimeout(() => setWaResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [waResendIn]);

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.origin + "/dashboard", data: { name } },
        });
        if (error) throw error;
        if (!data.session) {
          // Email confirmation required by Supabase Auth.
          toast.success("Check your email to confirm your account before signing in.");
          setMode("signin");
          setPassword("");
          return;
        }
        // First login → onboarding (link WhatsApp).
        recordSessionLifetime(remember);
        toast.success("Account created. Let's connect your WhatsApp.");
        navigate({ to: "/dashboard/onboarding" });
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        recordSessionLifetime(remember);
        navigate({ to: "/dashboard" });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Authentication failed");
    } finally { setLoading(false); }
  }

  async function handleGoogle() {
    setLoading(true);
    // Persist intent across the OAuth redirect; consumed on return in /dashboard.
    if (typeof window !== "undefined") {
      sessionStorage.setItem("memodrop.pending_remember", remember ? "1" : "0");
    }
    const result = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin + "/dashboard" });
    if (result.error) { toast.error("Google sign-in failed"); setLoading(false); return; }
    if (result.redirected) return;
    recordSessionLifetime(remember);
    navigate({ to: "/dashboard" });
  }

  async function handleWaRequest(e?: React.FormEvent) {
    e?.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/public/auth/whatsapp/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: waPhone, purpose: "login" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message ?? "Could not send code");
        return;
      }
      toast.success("Code sent on WhatsApp");
      setWaStep("code");
      setWaResendIn(60);
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleWaVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/public/auth/whatsapp/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: waPhone, code: waCode, purpose: "login" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.session) {
        toast.error(body?.message ?? "Verification failed");
        return;
      }
      const { error } = await supabase.auth.setSession({
        access_token: body.session.access_token,
        refresh_token: body.session.refresh_token,
      });
      if (error) {
        toast.error("Could not start session");
        return;
      }
      toast.success("Signed in");
      recordSessionLifetime(remember);
      const { data: who } = await supabase.auth.getUser();
      const needsEmail = /^wa_\d+@whatsapp\.memodrop\.local$/i.test(who.user?.email ?? "");
      if (body.created || needsEmail) {
        navigate({ to: "/dashboard/onboarding" });
      } else {
        navigate({ to: "/dashboard" });
      }
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-soft">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Brand />
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-md px-6 pb-16 pt-8">
        <Card className="shadow-elegant">
          <CardHeader className="text-center">
            <CardTitle className="font-display text-2xl">Welcome to Memodrop</CardTitle>
            <CardDescription>Sign in to manage your learning sessions</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs value={mode} onValueChange={(v) => setMode(v as "signin" | "signup" | "whatsapp")}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="signup">Sign up</TabsTrigger>
                <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
              </TabsList>

              {mode !== "whatsapp" && (
                <>
                  <Button type="button" variant="outline" className="mt-6 w-full" onClick={handleGoogle} disabled={loading}>
                    Continue with Google
                  </Button>
                  <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                    <div className="h-px flex-1 bg-border" /> OR <div className="h-px flex-1 bg-border" />
                  </div>
                </>
              )}

              <RememberMeRow remember={remember} setRemember={setRemember} />

              <TabsContent value="signin" className="mt-0">
                <form onSubmit={handleEmail} className="space-y-4">
                  <div><Label htmlFor="email">Email</Label><Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                  <div><Label htmlFor="password">Password</Label><Input id="password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
                  <Button type="submit" className="w-full" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</Button>
                </form>
              </TabsContent>
              <TabsContent value="signup" className="mt-0">
                <form onSubmit={handleEmail} className="space-y-4">
                  <div><Label htmlFor="name">Name</Label><Input id="name" required value={name} onChange={(e) => setName(e.target.value)} /></div>
                  <div><Label htmlFor="email2">Email</Label><Input id="email2" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                  <div><Label htmlFor="password2">Password</Label><Input id="password2" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
                  <Button type="submit" className="w-full" disabled={loading}>{loading ? "Creating…" : "Create account"}</Button>
                </form>
              </TabsContent>
              <TabsContent value="whatsapp" className="mt-0 pt-6">
                {waStep === "phone" ? (
                  <form onSubmit={handleWaRequest} className="space-y-4">
                    <div>
                      <Label htmlFor="waPhone">WhatsApp number</Label>
                      <Input
                        id="waPhone"
                        type="tel"
                        placeholder="+94771234567"
                        required
                        value={waPhone}
                        onChange={(e) => setWaPhone(e.target.value)}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        Include country code (e.g. +94 for Sri Lanka).
                      </p>
                    </div>
                    <Button type="submit" className="w-full" disabled={loading || !waPhone}>
                      {loading ? "Sending…" : "Send code"}
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleWaVerify} className="space-y-4">
                    <div>
                      <Label htmlFor="waCode">6-digit code</Label>
                      <Input
                        id="waCode"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        value={waCode}
                        onChange={(e) => setWaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      />
                      <p className="mt-1 text-xs text-muted-foreground">
                        We sent a code to {waPhone} on WhatsApp.
                      </p>
                    </div>
                    <Button type="submit" className="w-full" disabled={loading || waCode.length !== 6}>
                      {loading ? "Verifying…" : "Verify & sign in"}
                    </Button>
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        className="text-muted-foreground underline-offset-2 hover:underline"
                        onClick={() => { setWaStep("phone"); setWaCode(""); }}
                      >
                        Change number
                      </button>
                      <button
                        type="button"
                        disabled={waResendIn > 0 || loading}
                        className="text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50"
                        onClick={() => handleWaRequest()}
                      >
                        {waResendIn > 0 ? `Resend in ${waResendIn}s` : "Resend code"}
                      </button>
                    </div>
                  </form>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

function RememberMeRow({ remember, setRemember }: { remember: boolean; setRemember: (v: boolean) => void }) {
  return (
    <div className="mt-4 flex items-center gap-2">
      <Checkbox
        id="remember-me"
        checked={remember}
        onCheckedChange={(v) => setRemember(v === true)}
      />
      <Label htmlFor="remember-me" className="cursor-pointer text-sm font-normal text-muted-foreground">
        Remember me for 30 days
      </Label>
    </div>
  );
}


