import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { reconcileIdentitiesFn } from "@/lib/auth/identity.functions";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { DashboardSidebar } from "@/components/dashboard/dashboard-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { Toaster } from "@/components/ui/sonner";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Memodrop" }] }),
  component: DashboardLayout,
});

const SECTION_TITLES: Record<string, string> = {
  "/dashboard": "Overview",
  "/dashboard/sessions": "Sessions",
  "/dashboard/billing": "Billing",
  "/dashboard/settings": "Settings",
  "/dashboard/onboarding": "Onboarding",
};

function DashboardLayout() {
  const [isAdmin, setIsAdmin] = useState(false);
  const reconcile = useServerFn(reconcileIdentitiesFn);
  const path = useRouterState({ select: (r) => r.location.pathname });
  const section = useMemo(() => {
    const exact = SECTION_TITLES[path];
    if (exact) return exact;
    const match = Object.keys(SECTION_TITLES)
      .filter((k) => k !== "/dashboard" && path.startsWith(k))
      .sort((a, b) => b.length - a.length)[0];
    return match ? SECTION_TITLES[match] : "Overview";
  }, [path]);

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return;
      const { data } = await supabase.from("user_roles").select("role").eq("user_id", u.user.id);
      setIsAdmin(!!data?.some((r) => r.role === "superadmin"));
      try { await reconcile(); } catch { /* non-fatal */ }
    })();
  }, [reconcile]);

  return (
    <SidebarProvider>
      <div data-dashboard className="flex min-h-screen w-full bg-background text-foreground">
        <DashboardSidebar isAdmin={isAdmin} />
        <div className="flex flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur">
            <div className="flex items-center gap-3">
              <SidebarTrigger />
              <div className="flex items-baseline gap-2">
                <span className="text-xs uppercase tracking-wider text-muted-foreground">Dashboard</span>
                <span className="text-muted-foreground">/</span>
                <span className="text-sm font-semibold">{section}</span>
              </div>
            </div>
            <ThemeToggle />
          </header>
          <main className="flex-1 px-4 py-8 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-6xl"><Outlet /></div>
          </main>
        </div>
      </div>
      <Toaster richColors closeButton position="top-right" />
    </SidebarProvider>
  );
}
