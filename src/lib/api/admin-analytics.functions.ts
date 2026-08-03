// Superadmin analytics: aggregates for the admin overview dashboard.
// All date bucketing uses Sri Lanka time (Asia/Colombo, UTC+05:30).
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const TZ = "Asia/Colombo";

async function assertSuperadmin(ctx: any) {
  const { data, error } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "superadmin",
  });
  if (error) throw error;
  if (!data) throw new Error("Forbidden");
}

export type AdminAnalytics = {
  userGrowth: { date: string; cumulative: number }[]; // one entry per day since first user, in TZ
  funnel: { stage: string; users: number }[];
  dailySessions: { date: string; count: number }[]; // completed sessions per day (last 90d)
  uploads: { last30: { youtube: number; pdf: number }; all: { youtube: number; pdf: number } };
  revenue: { date: string; amount: number }[]; // per day, all-time
  planDistribution: { plan: string; display: string; count: number }[];
  topUsers: {
    all: { userId: string; name: string; email: string | null; plan: string | null; sessions: number; lastActive: string | null }[];
    last30: { userId: string; name: string; email: string | null; plan: string | null; sessions: number; lastActive: string | null }[];
  };
};

export const getAdminAnalytics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAnalytics> => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Run all queries in parallel
    const [
      profilesRes,
      sessionsRes,
      invoicesRes,
      plansRes,
    ] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, name, email, created_at, plan_id, last_active_at, conversation_state, lemon_squeezy_subscription_id, plan_status"),
      supabaseAdmin.from("sessions").select("id, user_id, content_type, content_url, content_filename, status, created_at, completed_at, flashcard_count_requested"),
      supabaseAdmin.from("invoices").select("amount_lkr, billing_date, created_at, status"),
      supabaseAdmin.from("plans").select("id, plan_name, display_name, is_free, sort_order, price_lkr"),
    ]);

    if (profilesRes.error) throw profilesRes.error;
    if (sessionsRes.error) throw sessionsRes.error;
    if (invoicesRes.error) throw invoicesRes.error;
    if (plansRes.error) throw plansRes.error;

    const profiles = profilesRes.data ?? [];
    const sessions = sessionsRes.data ?? [];
    const invoices = invoicesRes.data ?? [];
    const plans = plansRes.data ?? [];

    const plansById = new Map(plans.map((p) => [p.id, p]));

    // Helper: format a timestamp as YYYY-MM-DD in Asia/Colombo
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const dayKey = (iso: string | null | undefined): string | null => {
      if (!iso) return null;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return null;
      return fmt.format(d); // YYYY-MM-DD
    };
    const todayKey = fmt.format(new Date());

    // --- User growth: cumulative per day since first user ---
    const signupsByDay = new Map<string, number>();
    for (const p of profiles) {
      const k = dayKey(p.created_at);
      if (!k) continue;
      signupsByDay.set(k, (signupsByDay.get(k) ?? 0) + 1);
    }
    const growth: { date: string; cumulative: number }[] = [];
    if (signupsByDay.size > 0) {
      const sortedDates = [...signupsByDay.keys()].sort();
      const start = sortedDates[0];
      // Iterate day-by-day from start to today in TZ
      let cursor = new Date(start + "T00:00:00Z");
      const end = new Date(todayKey + "T00:00:00Z");
      let cumul = 0;
      while (cursor.getTime() <= end.getTime()) {
        const key = cursor.toISOString().slice(0, 10);
        cumul += signupsByDay.get(key) ?? 0;
        growth.push({ date: key, cumulative: cumul });
        cursor = new Date(cursor.getTime() + 86400000);
      }
    }

    // --- Funnel ---
    // Stage 1: greet (all registered users)
    const greetUsers = new Set(profiles.map((p) => p.id));
    // Stage 2: users who created a session
    const usersWithSession = new Set(sessions.map((s) => s.user_id));
    // Stage 3: users who uploaded content (URL or filename present)
    const usersWithUpload = new Set(
      sessions.filter((s) => s.content_url || s.content_filename).map((s) => s.user_id),
    );
    // Stage 4: flashcards generated -> session moved past 'processing'/'failed'
    const usersWithFlashcards = new Set(
      sessions
        .filter((s) => ["active", "paused", "completed"].includes(s.status))
        .map((s) => s.user_id),
    );
    // Stage 5: completed a session
    const usersCompleted = new Set(
      sessions.filter((s) => s.status === "completed").map((s) => s.user_id),
    );
    // Stage 6: upgraded to a paid plan
    const usersPaid = new Set(
      profiles
        .filter((p) => {
          const pl = p.plan_id ? plansById.get(p.plan_id) : null;
          return pl && !pl.is_free;
        })
        .map((p) => p.id),
    );

    const funnel = [
      { stage: "Greeted", users: greetUsers.size },
      { stage: "First session created", users: usersWithSession.size },
      { stage: "Content uploaded", users: usersWithUpload.size },
      { stage: "Flashcards generated", users: usersWithFlashcards.size },
      { stage: "Completed session", users: usersCompleted.size },
      { stage: "Upgraded to paid", users: usersPaid.size },
    ];

    // --- Daily sessions completed (last 90 days) ---
    const completedByDay = new Map<string, number>();
    for (const s of sessions) {
      if (s.status !== "completed") continue;
      const k = dayKey(s.completed_at ?? s.created_at);
      if (!k) continue;
      completedByDay.set(k, (completedByDay.get(k) ?? 0) + 1);
    }
    const dailySessions: { date: string; count: number }[] = [];
    {
      const end = new Date(todayKey + "T00:00:00Z");
      const start = new Date(end.getTime() - 89 * 86400000);
      let cursor = start;
      while (cursor.getTime() <= end.getTime()) {
        const key = cursor.toISOString().slice(0, 10);
        dailySessions.push({ date: key, count: completedByDay.get(key) ?? 0 });
        cursor = new Date(cursor.getTime() + 86400000);
      }
    }

    // --- Uploads (content type breakdown) ---
    const now = Date.now();
    const cutoff30 = now - 30 * 86400000;
    const uploads = {
      last30: { youtube: 0, pdf: 0 },
      all: { youtube: 0, pdf: 0 },
    };
    for (const s of sessions) {
      if (s.content_type !== "youtube" && s.content_type !== "pdf") continue;
      uploads.all[s.content_type as "youtube" | "pdf"] += 1;
      const t = new Date(s.created_at).getTime();
      if (t >= cutoff30) uploads.last30[s.content_type as "youtube" | "pdf"] += 1;
    }

    // --- Revenue per day (all time) ---
    const revenueByDay = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.status && inv.status.toLowerCase() !== "paid") continue;
      const k = dayKey(inv.billing_date ?? inv.created_at);
      if (!k) continue;
      revenueByDay.set(k, (revenueByDay.get(k) ?? 0) + Number(inv.amount_lkr ?? 0));
    }
    const revenue = [...revenueByDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, amount]) => ({ date, amount }));

    // --- Plan distribution ---
    const planCounts = new Map<string, number>();
    for (const p of profiles) {
      const pl = p.plan_id ? plansById.get(p.plan_id) : null;
      const key = pl?.plan_name ?? "free";
      planCounts.set(key, (planCounts.get(key) ?? 0) + 1);
    }
    const planDistribution = plans
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => ({
        plan: p.plan_name,
        display: p.display_name,
        count: planCounts.get(p.plan_name) ?? 0,
      }));

    // --- Top active users ---
    const buildTop = (since: number | null) => {
      const counts = new Map<string, number>();
      for (const s of sessions) {
        if (s.status !== "completed") continue;
        const t = new Date(s.completed_at ?? s.created_at).getTime();
        if (since !== null && t < since) continue;
        counts.set(s.user_id, (counts.get(s.user_id) ?? 0) + 1);
      }
      const profById = new Map(profiles.map((p) => [p.id, p]));
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([userId, sessionsCount]) => {
          const pr = profById.get(userId);
          const pl = pr?.plan_id ? plansById.get(pr.plan_id) : null;
          return {
            userId,
            name: pr?.name ?? "Unknown",
            email: pr?.email ?? null,
            plan: pl?.display_name ?? "Free",
            sessions: sessionsCount,
            lastActive: pr?.last_active_at ?? null,
          };
        });
    };

    return {
      userGrowth: growth,
      funnel,
      dailySessions,
      uploads,
      revenue,
      planDistribution,
      topUsers: {
        all: buildTop(null),
        last30: buildTop(now - 30 * 86400000),
      },
    };
  });
