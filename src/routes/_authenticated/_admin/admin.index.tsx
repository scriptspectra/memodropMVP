import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { PageHeader } from "@/components/admin/page-header";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { getAdminAnalytics, type AdminAnalytics } from "@/lib/api/admin-analytics.functions";

export const Route = createFileRoute("/_authenticated/_admin/admin/")({
  head: () => ({ meta: [{ title: "Admin overview — Memodrop" }] }),
  component: AdminOverview,
});

type Stats = {
  users: number;
  sessions: number;
  activeSessions: number;
  plans: number;
  waNumbers: number;
  paidUsers: number;
};

const COLORS = ["hsl(var(--primary))", "#8b5cf6", "#f59e0b", "#10b981", "#ef4444", "#06b6d4"];

function AdminOverview() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const fetchAnalytics = useServerFn(getAdminAnalytics);

  useEffect(() => {
    (async () => {
      const head = { count: "exact" as const, head: true };
      const [u, s, sa, p, w, pu] = await Promise.all([
        supabase.from("profiles").select("id", head),
        supabase.from("sessions").select("id", head),
        supabase.from("sessions").select("id", head).in("status", ["processing", "active"]),
        supabase.from("plans").select("id", head).eq("is_active", true),
        supabase.from("whatsapp_numbers").select("id", head),
        supabase.from("profiles").select("id", head).eq("plan_status", "active").not("lemon_squeezy_subscription_id", "is", null),
      ]);
      setStats({
        users: u.count ?? 0,
        sessions: s.count ?? 0,
        activeSessions: sa.count ?? 0,
        plans: p.count ?? 0,
        waNumbers: w.count ?? 0,
        paidUsers: pu.count ?? 0,
      });
    })();
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await fetchAnalytics();
        if (alive) setAnalytics(data);
      } catch (err) {
        console.error("Failed to load analytics", err);
      }
    };
    load();
    const interval = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [fetchAnalytics]);

  const cards = [
    { label: "Total users", value: stats?.users },
    { label: "Paid users", value: stats?.paidUsers },
    { label: "Total sessions", value: stats?.sessions },
    { label: "Active sessions", value: stats?.activeSessions },
    { label: "Active plans", value: stats?.plans },
    { label: "WhatsApp numbers", value: stats?.waNumbers },
  ];

  return (
    <>
      <PageHeader title="Overview" description="A snapshot of the platform right now. Dates in Sri Lanka Time (UTC+05:30)." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <Card key={c.label} className="shadow-elegant">
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle></CardHeader>
            <CardContent>
              <div className="font-display text-4xl font-semibold">
                {c.value ?? <span className="text-muted-foreground/40">—</span>}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <UserGrowthChart data={analytics?.userGrowth ?? []} />
        <DailySessionsChart data={analytics?.dailySessions ?? []} />
        <FunnelChart data={analytics?.funnel ?? []} />
        <RevenueChart data={analytics?.revenue ?? []} />
        <UploadsChart data={analytics?.uploads} />
        <PlanDistributionChart data={analytics?.planDistribution ?? []} />
        <div className="lg:col-span-2">
          <TopUsersTable data={analytics?.topUsers} />
        </div>
      </div>
    </>
  );
}

/* ---------- User Growth ---------- */
type GrowthRange = "7" | "30" | "90" | "all";

function UserGrowthChart({ data }: { data: { date: string; cumulative: number }[] }) {
  const [range, setRange] = useState<GrowthRange>("30");

  const { series, growthPct } = useMemo(() => {
    if (data.length === 0) return { series: [], growthPct: null as number | null };
    let n: number;
    if (range === "all") n = data.length;
    else n = Math.min(parseInt(range, 10), data.length);
    const series = data.slice(-n);
    // Growth vs previous period
    let growthPct: number | null = null;
    if (range !== "all") {
      const startNow = series[0]?.cumulative ?? 0;
      const endNow = series[series.length - 1]?.cumulative ?? 0;
      const currentAdded = endNow - startNow;
      const prevSlice = data.slice(Math.max(0, data.length - 2 * n), Math.max(0, data.length - n));
      if (prevSlice.length > 0) {
        const prevAdded = (prevSlice[prevSlice.length - 1]?.cumulative ?? 0) - (prevSlice[0]?.cumulative ?? 0);
        if (prevAdded > 0) growthPct = ((currentAdded - prevAdded) / prevAdded) * 100;
        else if (currentAdded > 0) growthPct = 100;
        else growthPct = 0;
      }
    }
    return { series, growthPct };
  }, [data, range]);

  return (
    <Card className="shadow-elegant">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>User Growth</CardTitle>
          <CardDescription>
            {growthPct !== null ? (
              <span className={growthPct >= 0 ? "text-emerald-600" : "text-red-600"}>
                {growthPct >= 0 ? "+" : ""}{growthPct.toFixed(1)}% vs previous period
              </span>
            ) : (
              "Cumulative registrations"
            )}
          </CardDescription>
        </div>
        <RangeTabs value={range} onChange={(v) => setRange(v as GrowthRange)} options={[["7", "7d"], ["30", "30d"], ["90", "90d"], ["all", "All"]]} />
      </CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} minTickGap={20} />
            <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
            <Tooltip />
            <Line type="monotone" dataKey="cumulative" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

/* ---------- Daily Sessions ---------- */
function DailySessionsChart({ data }: { data: { date: string; count: number }[] }) {
  const [range, setRange] = useState<"7" | "30" | "90">("7");
  const n = parseInt(range, 10);
  const series = data.slice(-n);
  const today = series[series.length - 1]?.count ?? 0;
  const yesterday = series[series.length - 2]?.count ?? 0;
  const diff = today - yesterday;

  return (
    <Card className="shadow-elegant">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>Learning Sessions</CardTitle>
          <CardDescription>
            Today: <b>{today}</b> · Yesterday: {yesterday}{" "}
            <span className={diff >= 0 ? "text-emerald-600" : "text-red-600"}>
              ({diff >= 0 ? "+" : ""}{diff})
            </span>
          </CardDescription>
        </div>
        <RangeTabs value={range} onChange={(v) => setRange(v as any)} options={[["7", "7d"], ["30", "30d"], ["90", "90d"]]} />
      </CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} minTickGap={20} />
            <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="count" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

/* ---------- Funnel ---------- */
function FunnelChart({ data }: { data: { stage: string; users: number }[] }) {
  const max = data[0]?.users ?? 0;
  return (
    <Card className="shadow-elegant">
      <CardHeader>
        <CardTitle>User Journey</CardTitle>
        <CardDescription>Drop-off through the activation funnel</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {data.length === 0 && <p className="text-sm text-muted-foreground">No data yet.</p>}
        {data.map((s, i) => {
          const prev = i > 0 ? data[i - 1].users : null;
          const pctOfMax = max > 0 ? (s.users / max) * 100 : 0;
          const conv = prev !== null && prev > 0 ? (s.users / prev) * 100 : null;
          return (
            <div key={s.stage}>
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">{i + 1}. {s.stage}</span>
                <span className="text-muted-foreground">
                  <b className="text-foreground">{s.users}</b>
                  {conv !== null && <span className="ml-2 text-xs">({conv.toFixed(0)}%)</span>}
                </span>
              </div>
              <div className="mt-1 h-6 w-full overflow-hidden rounded-md bg-muted">
                <div
                  className="h-full bg-primary/80 transition-all"
                  style={{ width: `${Math.max(pctOfMax, s.users > 0 ? 3 : 0)}%` }}
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

/* ---------- Revenue ---------- */
function RevenueChart({ data }: { data: { date: string; amount: number }[] }) {
  const [range, setRange] = useState<"30" | "90" | "365" | "all">("30");

  const series = useMemo(() => {
    if (data.length === 0) return [];
    if (range === "all") return data;
    const n = parseInt(range, 10);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - n);
    const cutoffKey = cutoff.toISOString().slice(0, 10);
    return data.filter((d) => d.date >= cutoffKey);
  }, [data, range]);

  const total = series.reduce((sum, d) => sum + d.amount, 0);

  return (
    <Card className="shadow-elegant">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>Revenue</CardTitle>
          <CardDescription>Total: <b>LKR {total.toLocaleString()}</b></CardDescription>
        </div>
        <RangeTabs value={range} onChange={(v) => setRange(v as any)} options={[["30", "30d"], ["90", "90d"], ["365", "12mo"], ["all", "All"]]} />
      </CardHeader>
      <CardContent className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} minTickGap={20} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v: any) => `LKR ${Number(v).toLocaleString()}`} />
            <Line type="monotone" dataKey="amount" stroke="#10b981" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

/* ---------- Uploads (doughnut) ---------- */
function UploadsChart({ data }: { data: AdminAnalytics["uploads"] | undefined }) {
  const [range, setRange] = useState<"30" | "all">("30");
  const source = data ? (range === "30" ? data.last30 : data.all) : { youtube: 0, pdf: 0 };
  const total = source.youtube + source.pdf;
  const chartData = [
    { name: "YouTube Videos", value: source.youtube, color: "#ef4444" },
    { name: "PDF Documents", value: source.pdf, color: "#3b82f6" },
  ];
  return (
    <Card className="shadow-elegant">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>Content Uploaded</CardTitle>
          <CardDescription>Total uploads: <b>{total}</b></CardDescription>
        </div>
        <RangeTabs value={range} onChange={(v) => setRange(v as any)} options={[["30", "30d"], ["all", "All"]]} />
      </CardHeader>
      <CardContent className="h-64">
        {total === 0 ? (
          <p className="pt-12 text-center text-sm text-muted-foreground">No uploads yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={chartData} innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="value" nameKey="name">
                {chartData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
              </Pie>
              <Tooltip formatter={(v: any, n: any) => [`${v} (${total > 0 ? ((v / total) * 100).toFixed(1) : 0}%)`, n]} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- Plan distribution (doughnut) ---------- */
function PlanDistributionChart({ data }: { data: { plan: string; display: string; count: number }[] }) {
  const total = data.reduce((sum, d) => sum + d.count, 0);
  return (
    <Card className="shadow-elegant">
      <CardHeader>
        <CardTitle>Plan Distribution</CardTitle>
        <CardDescription>Total users: <b>{total}</b></CardDescription>
      </CardHeader>
      <CardContent className="h-64">
        {total === 0 ? (
          <p className="pt-12 text-center text-sm text-muted-foreground">No users yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={data} innerRadius={50} outerRadius={80} paddingAngle={2} dataKey="count" nameKey="display">
                {data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip formatter={(v: any, n: any) => [`${v} (${total > 0 ? ((v / total) * 100).toFixed(1) : 0}%)`, n]} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- Top Users leaderboard ---------- */
function TopUsersTable({ data }: { data: AdminAnalytics["topUsers"] | undefined }) {
  const [range, setRange] = useState<"30" | "all">("all");
  const rows = data ? (range === "30" ? data.last30 : data.all) : [];
  return (
    <Card className="shadow-elegant">
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle>Most Active Users</CardTitle>
          <CardDescription>Top 10 by completed learning sessions</CardDescription>
        </div>
        <RangeTabs value={range} onChange={(v) => setRange(v as any)} options={[["30", "30d"], ["all", "All"]]} />
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">#</TableHead>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Sessions</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Last active</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={5} className="py-6 text-center text-sm text-muted-foreground">No completed sessions yet.</TableCell></TableRow>
            )}
            {rows.map((u, i) => (
              <TableRow key={u.userId}>
                <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                <TableCell>
                  <div className="font-medium">{u.name}</div>
                  {u.email && <div className="text-xs text-muted-foreground">{u.email}</div>}
                </TableCell>
                <TableCell className="text-right font-semibold">{u.sessions}</TableCell>
                <TableCell><Badge variant="outline">{u.plan}</Badge></TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {u.lastActive ? new Date(u.lastActive).toLocaleString("en-GB", { timeZone: "Asia/Colombo" }) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/* ---------- Range Tabs ---------- */
function RangeTabs({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <Tabs value={value} onValueChange={onChange}>
      <TabsList className="h-8">
        {options.map(([v, label]) => (
          <TabsTrigger key={v} value={v} className="h-6 px-2 text-xs">{label}</TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
