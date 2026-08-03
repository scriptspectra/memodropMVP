import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/admin/page-header";
import {
  listWebhookEvents,
  replayWebhookEvent,
  markEventProcessed,
  resyncSubscription,
  findUserByEmail,
  adminSetSubscriptionState,
  resendLastInvoiceNotice,
  listStuckSubscriptions,
  runWebhookScenario,
  type WebhookEventRow,
} from "@/lib/billing/admin-ops.functions";

export const Route = createFileRoute("/_authenticated/_admin/admin/billing-ops")({
  head: () => ({ meta: [{ title: "Billing ops — Memodrop admin" }] }),
  component: BillingOps,
});

function statusBadge(row: WebhookEventRow) {
  if (row.processed_at) return <Badge variant="default">processed</Badge>;
  if (row.last_error) return <Badge variant="destructive">failed</Badge>;
  return <Badge variant="secondary">pending</Badge>;
}

function BillingOps() {
  const list = useServerFn(listWebhookEvents);
  const replay = useServerFn(replayWebhookEvent);
  const markDone = useServerFn(markEventProcessed);
  const resync = useServerFn(resyncSubscription);
  const findUser = useServerFn(findUserByEmail);
  const setState = useServerFn(adminSetSubscriptionState);
  const resendInv = useServerFn(resendLastInvoiceNotice);
  const stuck = useServerFn(listStuckSubscriptions);
  const runScenario = useServerFn(runWebhookScenario);

  const [events, setEvents] = useState<WebhookEventRow[]>([]);
  const [stuckRows, setStuckRows] = useState<any[]>([]);
  const [lsSubId, setLsSubId] = useState("");
  const [email, setEmail] = useState("");
  const [foundUser, setFoundUser] = useState<any>(null);
  const [scenarioResult, setScenarioResult] = useState<any>(null);

  async function refresh() {
    try {
      const [e, s] = await Promise.all([list(), stuck()]);
      setEvents(e);
      setStuckRows(s as any[]);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to load");
    }
  }
  useEffect(() => { refresh(); }, []);

  async function withToast<T>(label: string, fn: () => Promise<T>) {
    try {
      await fn();
      toast.success(label);
      await refresh();
    } catch (err: any) {
      toast.error(err?.message ?? `${label} failed`);
    }
  }

  return (
    <>
      <PageHeader
        title="Billing ops"
        description="Inspect Lemon Squeezy webhooks, recover stuck subscriptions, and run end-to-end scenario tests."
        action={<Button variant="outline" onClick={refresh}>Refresh</Button>}
      />

      {/* Stuck subscriptions */}
      <Card className="mb-6">
        <CardHeader><CardTitle>Past-due over 48h (should be suspended)</CardTitle></CardHeader>
        <CardContent>
          {stuckRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">None. The grace sweeper is keeping up.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {stuckRows.map((r) => (
                <li key={r.id} className="flex items-center justify-between rounded border p-2">
                  <span>
                    user {r.user_id.slice(0, 8)} — failed {r.payment_failed_at}
                  </span>
                  <Button size="sm" variant="outline" onClick={() =>
                    withToast("Suspended", () => setState({ data: { userId: r.user_id, action: "suspend" } }))
                  }>Force suspend</Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Webhook events */}
      <Card className="mb-6">
        <CardHeader><CardTitle>Recent webhook events</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted-foreground">
                <th className="p-2">Event</th><th className="p-2">Status</th><th className="p-2">Attempts</th><th className="p-2">Received</th><th className="p-2">Error</th><th className="p-2">Actions</th>
              </tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-t">
                    <td className="p-2 font-mono text-xs">{e.event_name}</td>
                    <td className="p-2">{statusBadge(e)}</td>
                    <td className="p-2">{e.attempts}</td>
                    <td className="p-2 text-xs">{new Date(e.received_at).toLocaleString()}</td>
                    <td className="p-2 text-xs text-destructive max-w-xs truncate" title={e.last_error ?? ""}>{e.last_error ?? ""}</td>
                    <td className="p-2 space-x-1">
                      <Button size="sm" variant="outline" onClick={() => withToast("Replayed", () => replay({ data: { id: e.id } }))}>Replay</Button>
                      {!e.processed_at && (
                        <Button size="sm" variant="ghost" onClick={() => withToast("Marked", () => markDone({ data: { id: e.id } }))}>Mark done</Button>
                      )}
                    </td>
                  </tr>
                ))}
                {events.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">No events yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Resync */}
      <Card className="mb-6">
        <CardHeader><CardTitle>Resync subscription from Lemon Squeezy</CardTitle></CardHeader>
        <CardContent className="flex gap-2">
          <Input placeholder="LS subscription id" value={lsSubId} onChange={(e) => setLsSubId(e.target.value)} />
          <Button onClick={() => withToast("Resynced", () => resync({ data: { lsSubscriptionId: lsSubId.trim() } }))} disabled={!lsSubId.trim()}>Resync</Button>
        </CardContent>
      </Card>

      {/* Per-user ops */}
      <Card className="mb-6">
        <CardHeader><CardTitle>Manual user ops</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input placeholder="user email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Button variant="outline" onClick={async () => {
              try { const r = await findUser({ data: { email } }); setFoundUser(r); if (!r.profile) toast.error("Not found"); }
              catch (err: any) { toast.error(err?.message ?? "Lookup failed"); }
            }} disabled={!email.trim()}>Find</Button>
          </div>
          {foundUser?.profile && (
            <div className="rounded border p-3 text-sm space-y-2">
              <div><b>{foundUser.profile.email}</b> — plan_status: {foundUser.profile.plan_status}, account: {foundUser.profile.account_status}</div>
              {foundUser.subscription && (
                <div className="text-xs text-muted-foreground">sub {foundUser.subscription.lemon_squeezy_subscription_id} — status {foundUser.subscription.status} / billing {foundUser.subscription.billing_status}</div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => withToast("Activated", () => setState({ data: { userId: foundUser.profile.id, action: "activate" } }))}>Activate</Button>
                <Button size="sm" variant="outline" onClick={() => withToast("Suspended", () => setState({ data: { userId: foundUser.profile.id, action: "suspend" } }))}>Suspend</Button>
                <Button size="sm" variant="outline" onClick={() => withToast("Expired", () => setState({ data: { userId: foundUser.profile.id, action: "expire" } }))}>Expire</Button>
                <Button size="sm" variant="ghost" onClick={() => withToast("Notice resent", () => resendInv({ data: { userId: foundUser.profile.id } }))}>Resend invoice notice</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Scenario simulator */}
      <Card>
        <CardHeader>
          <CardTitle>Scenario simulator</CardTitle>
          <p className="text-sm text-muted-foreground">Posts properly-signed synthetic webhooks to the live handler. Pick a target user first.</p>
        </CardHeader>
        <CardContent className="space-y-3">
          {!foundUser?.profile ? (
            <p className="text-sm text-muted-foreground">Find a user above to enable scenarios.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "duplicate", label: "Duplicate delivery (3×)" },
                  { id: "out_of_order_expired_then_updated", label: "Out-of-order: expired → older update" },
                  { id: "past_due_then_recovered", label: "Past due → recovered" },
                  { id: "invalid_signature", label: "Invalid signature (expect 401)" },
                  { id: "modified_payload", label: "Modified payload (expect 401)" },
                ].map((s) => (
                  <Button key={s.id} size="sm" variant="outline" onClick={async () => {
                    try {
                      const r = await runScenario({ data: {
                        scenario: s.id as any,
                        targetUserId: foundUser.profile.id,
                        origin: window.location.origin,
                      } });
                      setScenarioResult({ scenario: s.id, ...r });
                      toast.success(`${s.label} done`);
                      await refresh();
                    } catch (err: any) { toast.error(err?.message ?? "Scenario failed"); }
                  }}>{s.label}</Button>
                ))}
              </div>
              {scenarioResult && (
                <pre className="rounded border bg-muted/50 p-3 text-xs overflow-auto">{JSON.stringify(scenarioResult, null, 2)}</pre>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
