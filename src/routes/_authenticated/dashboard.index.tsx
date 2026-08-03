import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { PageHeader } from "@/components/admin/page-header";
import { getBillingSummary, type BillingSummary } from "@/lib/payments/billing.functions";
import { ArrowUpRight, CheckCircle2, Lock, Phone, Plus, Sparkles } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard/")({
  head: () => ({ meta: [{ title: "Dashboard — Memodrop" }] }),
  component: DashboardHome,
});

type Profile = { name: string | null; whatsapp_number: string | null; whatsapp_verified: boolean | null; plan_id: string | null };
type Plan = { id: string; display_name: string };
type SessionRow = { id: string; content_title: string | null; status: string; created_at: string };

function DashboardHome() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [counts, setCounts] = useState({ sessions: 0, active: 0, completed: 0 });
  const [loadedProfile, setLoadedProfile] = useState(false);
  const [emailIsSynthetic, setEmailIsSynthetic] = useState(false);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const fetchSummary = useServerFn(getBillingSummary);

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      setEmailIsSynthetic(/^wa_\d+@whatsapp\.memodrop\.local$/i.test(u.user.email ?? ""));
      const { data: p } = await supabase.from("profiles").select("name,whatsapp_number,whatsapp_verified,plan_id").eq("id", u.user.id).maybeSingle();
      setProfile(p as Profile | null);
      setLoadedProfile(true);
      if (p?.plan_id) {
        const { data: pl } = await supabase.from("plans").select("id,display_name").eq("id", p.plan_id).maybeSingle();
        setPlan(pl as Plan | null);
      }
      const head = { count: "exact" as const, head: true };
      const [{ count: total }, { count: active }, { count: done }, { data: recent }, s] = await Promise.all([
        supabase.from("sessions").select("id", head).eq("user_id", u.user.id),
        supabase.from("sessions").select("id", head).eq("user_id", u.user.id).in("status", ["processing", "active"]),
        supabase.from("sessions").select("id", head).eq("user_id", u.user.id).eq("status", "completed"),
        supabase.from("sessions").select("id,content_title,status,created_at").eq("user_id", u.user.id).order("created_at", { ascending: false }).limit(5),
        fetchSummary({}).catch(() => null),
      ]);
      setCounts({ sessions: total ?? 0, active: active ?? 0, completed: done ?? 0 });
      setSessions((recent as SessionRow[]) ?? []);
      setSummary(s);
    })();
  }, [fetchSummary]);

  // First-login onboarding: redirect if WhatsApp not linked OR no real email/password set yet.
  useEffect(() => {
    if (!loadedProfile || !profile) return;
    const needsWa = !profile.whatsapp_number;
    const needsEmail = emailIsSynthetic;
    if (!needsWa && !needsEmail) return;
    navigate({ to: "/dashboard/onboarding" });
  }, [loadedProfile, profile, emailIsSynthetic, navigate]);

  const linkWa = !profile?.whatsapp_number || !profile?.whatsapp_verified;

  return (
    <>
      <PageHeader
        title={`Welcome${profile?.name ? `, ${profile.name.split(" ")[0]}` : ""} 👋`}
        description="Snapshot of your learning. The upload flow ships in the next phase."
      />

      <Card className={`mb-6 shadow-elegant ${linkWa ? "border-primary/40 bg-gradient-soft shadow-glow" : ""}`}>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-primary text-primary-foreground">
              {linkWa ? <Phone className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
            </div>
            <div>
              <div className="font-display font-semibold">
                {linkWa ? "Link your WhatsApp number" : "WhatsApp connected"}
              </div>
              <div className="text-sm text-muted-foreground">
                {linkWa
                  ? "All lessons arrive on WhatsApp — connect your number to start."
                  : (
                    <>
                      Lessons delivered to <span className="font-medium text-foreground">{profile?.whatsapp_number}</span>{" "}
                      <Badge variant="secondary" className="ml-1">Verified</Badge>
                    </>
                  )}
              </div>
            </div>
          </div>
          {linkWa ? (
            <Link to="/dashboard/onboarding"><Button>Link now<ArrowUpRight className="ml-1 h-4 w-4" /></Button></Link>
          ) : (
            <Link to="/dashboard/settings"><Button variant="outline" size="sm">Manage</Button></Link>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Sessions" value={counts.sessions} />
        <StatCard label="Active now" value={counts.active} highlight />
        <StatCard label="Completed" value={counts.completed} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 shadow-elegant">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Recent sessions</CardTitle>
            <Link to="/dashboard/sessions" className="text-xs text-primary hover:underline">View all</Link>
          </CardHeader>
          <CardContent>
            {sessions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                No sessions yet. Send your first video or PDF on WhatsApp once your number is linked.
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {sessions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-3">
                    <div>
                      <div className="font-medium">{s.content_title ?? "Untitled session"}</div>
                      <div className="text-xs text-muted-foreground">{new Date(s.created_at).toLocaleDateString()}</div>
                    </div>
                    <Badge variant={s.status === "active" ? "default" : "secondary"}>{s.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-elegant">
          <CardHeader><CardTitle className="text-base">Your plan</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="font-display text-2xl font-semibold">{plan?.display_name ?? "Free"}</div>
            {summary && summary.uploads_allowed > 0 && (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Uploads this month</span>
                  <span>{summary.uploads_used} / {summary.uploads_allowed}</span>
                </div>
                <Progress
                  value={Math.min(100, Math.round((summary.uploads_used / summary.uploads_allowed) * 100))}
                />
              </div>
            )}
            <Link to="/dashboard/billing"><Button className="w-full bg-gradient-primary text-primary-foreground hover:opacity-90"><Sparkles className="mr-1 h-4 w-4" />See plans</Button></Link>
          </CardContent>
        </Card>
      </div>

      {(() => {
        const overLimit = !!summary && summary.uploads_allowed > 0 && summary.uploads_used >= summary.uploads_allowed;
        return (
          <Card className="mt-6 shadow-elegant">
            <CardHeader><CardTitle className="text-base">Start a new session</CardTitle></CardHeader>
            <CardContent>
              <div className={`rounded-xl border border-dashed p-8 text-center ${overLimit ? "border-destructive/50 bg-destructive/5" : "border-border"}`}>
                {overLimit ? (
                  <>
                    <Lock className="mx-auto h-6 w-6 text-destructive" />
                    <p className="mt-2 text-sm font-medium text-destructive">
                      Monthly upload limit reached ({summary!.uploads_used}/{summary!.uploads_allowed}).
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Upgrade your plan to keep uploading this month.
                    </p>
                    <Link to="/dashboard/billing"><Button className="mt-3" size="sm">Upgrade plan</Button></Link>
                  </>
                ) : (
                  <>
                    <Plus className="mx-auto h-6 w-6 text-muted-foreground" />
                    <p className="mt-2 text-sm text-muted-foreground">Upload arriving in Phase 5. For now, drop content directly to the Memodrop WhatsApp bot.</p>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })()}
    </>
  );
}

function StatCard({ label, value, highlight }: { label: string; value: number; highlight?: boolean }) {
  return (
    <Card className={`shadow-elegant ${highlight ? "border-primary/40" : ""}`}>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
      <CardContent><div className="font-display text-4xl font-semibold">{value}</div></CardContent>
    </Card>
  );
}
