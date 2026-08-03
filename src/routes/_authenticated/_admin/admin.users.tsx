import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useServerFn } from "@tanstack/react-start";
import { deleteUserAccount } from "@/lib/api/admin-users.functions";
import { PageHeader } from "@/components/admin/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/_admin/admin/users")({
  head: () => ({ meta: [{ title: "Users — Memodrop admin" }] }),
  component: UsersPage,
});

type Profile = {
  id: string;
  name: string | null;
  email: string | null;
  whatsapp_number: string | null;
  plan_id: string | null;
  plan_status: string | null;
  created_at: string;
};
type Plan = { id: string; display_name: string; plan_name: string };

function UsersPage() {
  const [users, setUsers] = useState<Profile[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [q, setQ] = useState("");
  const [meId, setMeId] = useState<string | null>(null);
  const [superIds, setSuperIds] = useState<Set<string>>(new Set());
  const [toDelete, setToDelete] = useState<Profile | null>(null);
  const [confirmEmail, setConfirmEmail] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deleteFn = useServerFn(deleteUserAccount);

  async function load() {
    const [{ data: u }, { data: p }, { data: roles }, meRes] = await Promise.all([
      supabase.from("profiles").select("id,name,email,whatsapp_number,plan_id,plan_status,created_at").order("created_at", { ascending: false }).limit(500),
      supabase.from("plans").select("id,display_name,plan_name").order("sort_order"),
      supabase.from("user_roles").select("user_id, role").eq("role", "superadmin"),
      supabase.auth.getUser(),
    ]);
    setUsers((u as Profile[]) ?? []);
    setPlans((p as Plan[]) ?? []);
    setSuperIds(new Set(((roles as { user_id: string }[]) ?? []).map((r) => r.user_id)));
    setMeId(meRes.data.user?.id ?? null);
  }
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return users;
    return users.filter((u) => [u.name, u.email, u.whatsapp_number].some((v) => v?.toLowerCase().includes(t)));
  }, [q, users]);

  async function changePlan(id: string, planId: string) {
    const { error } = await supabase.from("profiles").update({ plan_id: planId }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success("Plan updated");
    load();
  }
  async function toggleSuspend(id: string, current: string | null) {
    const next = current === "suspended" ? "active" : "suspended";
    const { error } = await supabase.from("profiles").update({ plan_status: next }).eq("id", id);
    if (error) return toast.error(error.message);
    toast.success(next === "suspended" ? "User suspended" : "User reactivated");
    load();
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await deleteFn({ data: { userId: toDelete.id, confirmEmail } });
      toast.success("User account deleted");
      setToDelete(null);
      setConfirmEmail("");
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to delete user");
    } finally {
      setDeleting(false);
    }
  }

  const expectedEmail = (toDelete?.email ?? "").trim().toLowerCase();
  const matchOk = !!expectedEmail && confirmEmail.trim().toLowerCase() === expectedEmail;

  return (
    <>
      <PageHeader title="Users" description={`${users.length} accounts total`} />
      <div className="mb-4 max-w-sm">
        <Input placeholder="Search by name, email, or WhatsApp…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Card className="shadow-elegant">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>WhatsApp</TableHead>
              <TableHead>Plan</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((u) => {
              const isSelf = u.id === meId;
              const isSuper = superIds.has(u.id);
              const canDelete = !isSelf && !isSuper;
              return (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">{u.email ?? "—"}</div>
                  </TableCell>
                  <TableCell className="text-sm">{u.whatsapp_number ?? <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    <Select value={u.plan_id ?? undefined} onValueChange={(v) => changePlan(u.id, v)}>
                      <SelectTrigger className="h-8 w-[140px]"><SelectValue placeholder="—" /></SelectTrigger>
                      <SelectContent>
                        {plans.map((p) => <SelectItem key={p.id} value={p.id}>{p.display_name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.plan_status === "suspended" ? "destructive" : "secondary"}>{u.plan_status ?? "active"}</Badge>
                    {isSuper && <Badge variant="outline" className="ml-2">superadmin</Badge>}
                  </TableCell>
                  <TableCell className="text-right space-x-2">
                    <Button size="sm" variant="outline" onClick={() => toggleSuspend(u.id, u.plan_status)}>
                      {u.plan_status === "suspended" ? "Reactivate" : "Suspend"}
                    </Button>
                    {canDelete && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => { setToDelete(u); setConfirmEmail(""); }}
                      >
                        Delete
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {filtered.length === 0 && (
              <TableRow><TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">No users found.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </Card>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => { if (!o) { setToDelete(null); setConfirmEmail(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete this account?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  This will permanently remove <span className="font-medium text-foreground">{toDelete?.email ?? toDelete?.name ?? toDelete?.id}</span> and all associated data:
                  profile, sessions, flashcards & quizzes, billing rows, role grants, OTPs, and conversation state.
                  Message and bot-conversation logs are kept but unlinked from the user. This cannot be undone.
                </p>
                <p>To confirm, type the user's email below:</p>
                <p className="font-mono text-xs text-foreground">{toDelete?.email ?? "—"}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            autoFocus
            value={confirmEmail}
            onChange={(e) => setConfirmEmail(e.target.value)}
            placeholder="Type email to confirm"
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!matchOk || deleting}
              onClick={(e) => { e.preventDefault(); confirmDelete(); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
