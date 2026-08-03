import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { Home, ListChecks, CreditCard, Settings, Shield, LogOut } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Brand } from "@/components/brand";
import { supabase } from "@/integrations/supabase/client";

type Item = { url: string; title: string; icon: typeof Home; exact?: boolean };

export function DashboardSidebar({ isAdmin }: { isAdmin: boolean }) {
  const path = useRouterState({ select: (r) => r.location.pathname });
  const navigate = useNavigate();

  const learning: Item[] = [
    { url: "/dashboard", title: "Overview", icon: Home, exact: true },
    { url: "/dashboard/sessions", title: "Sessions", icon: ListChecks },
  ];
  const account: Item[] = [
    { url: "/dashboard/billing", title: "Billing", icon: CreditCard },
    { url: "/dashboard/settings", title: "Settings", icon: Settings },
  ];

  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/" });
  }

  const renderGroup = (label: string, items: Item[]) => (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((it) => {
            const active = it.exact ? path === it.url : path === it.url || path.startsWith(it.url + "/");
            return (
              <SidebarMenuItem key={it.url}>
                <SidebarMenuButton asChild isActive={active}>
                  <Link to={it.url} className="flex items-center gap-2">
                    <it.icon className="h-4 w-4" /><span>{it.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="border-b border-sidebar-border bg-gradient-soft">
        <div className="px-2 py-2"><Brand /></div>
      </SidebarHeader>
      <SidebarContent>
        {renderGroup("Learning", learning)}
        {renderGroup("Account", account)}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <SidebarMenu>
          {isAdmin && (
            <SidebarMenuItem>
              <SidebarMenuButton asChild>
                <Link to="/admin" className="flex items-center gap-2">
                  <Shield className="h-4 w-4" /><span>Admin</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <SidebarMenuButton onClick={signOut}>
              <LogOut className="h-4 w-4" /><span>Sign out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
