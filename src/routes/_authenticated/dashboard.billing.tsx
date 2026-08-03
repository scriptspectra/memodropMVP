import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, Download, Loader2, RefreshCw } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/admin/page-header";
import { useLemonSqueezyCheckout } from "@/hooks/useLemonSqueezyCheckout";
import {
  getBillingSummary, listInvoices,
  cancelSubscription, changeSubscription, downloadInvoice,
  type BillingSummary, type InvoiceRow,
} from "@/lib/payments/billing.functions";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/dashboard/billing")({
  head: () => ({ meta: [{ title: "Billing — Memodrop" }] }),
  component: Billing,
});

type Plan = {
  id: string; display_name: string; price_lkr: number; display_price_label: string | null;
  display_features: string[]; highlight_plan: boolean; is_free: boolean; cta_text: string;
  lemon_squeezy_variant_id: string | null;
};

type PendingChange = { plan: Plan; direction: "upgrade" | "downgrade" } | null;

function Billing() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [waVerified, setWaVerified] = useState(true);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingChange>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [changeLoading, setChangeLoading] = useState(false);
  const [syncingCheckout, setSyncingCheckout] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const { openCheckout, loading } = useLemonSqueezyCheckout();
  const fetchSummary = useServerFn(getBillingSummary);
  const fetchInvoices = useServerFn(listInvoices);
  const cancelFn = useServerFn(cancelSubscription);
  const changeFn = useServerFn(changeSubscription);
  const downloadFn = useServerFn(downloadInvoice);

  const load = useCallback(async () => {
    const [{ data: ps }, s, inv, { data: userData }] = await Promise.all([
      supabase.from("plans")
        .select("id,display_name,price_lkr,display_price_label,display_features,highlight_plan,is_free,cta_text,lemon_squeezy_variant_id")
        .eq("is_active", true).order("sort_order"),
      fetchSummary({}).catch((e) => { console.error(e); return null; }),
      fetchInvoices({}).catch((e) => { console.error(e); return [] as InvoiceRow[]; }),
      supabase.auth.getUser(),
    ]);
    setPlans((ps as unknown as Plan[]) ?? []);
    setSummary(s);
    setInvoices(inv ?? []);
    if (userData.user) {
      const { data: prof } = await supabase
        .from("profiles").select("whatsapp_verified").eq("id", userData.user.id).maybeSingle();
      setWaVerified(!!(prof as any)?.whatsapp_verified);
    }
    return s;
  }, [fetchSummary, fetchInvoices]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("checkout") !== "success") return;

    let cancelled = false;
    setSyncingCheckout(true);
    (async () => {
      for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
        const nextSummary = await load();
        if (nextSummary?.plan && !nextSummary.plan.is_free) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!cancelled) setSyncingCheckout(false);
    })();

    return () => { cancelled = true; };
  }, [load]);



  async function confirmChange() {
    if (!pending) return;
    setChangeLoading(true);
    try {
      const res = await changeFn({ data: { planId: pending.plan.id } });
      toast.success(
        res.direction === "upgrade"
          ? `Upgraded to ${res.planDisplayName}. Proration applied to your next statement.`
          : `Downgrade to ${res.planDisplayName} scheduled for the end of your billing cycle.`,
      );
      setPending(null);
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not change plan");
    } finally { setChangeLoading(false); }
  }

  async function confirmCancellation() {
    setCancelLoading(true);
    try {
      const res = await cancelFn({});
      toast.success(
        res.endsAt
          ? `Subscription will end on ${new Date(res.endsAt).toLocaleDateString()}.`
          : "Subscription scheduled to cancel.",
      );
      setConfirmCancel(false);
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not cancel subscription");
    } finally { setCancelLoading(false); }
  }

  async function handleDownload(invoiceId: string) {
    setDownloadingId(invoiceId);
    try {
      const { base64, contentType, filename } = await downloadFn({ data: { invoiceId } });
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: contentType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      toast.error(e?.message ?? "Could not download invoice");
    } finally { setDownloadingId(null); }
  }

  const currentPlan = summary?.plan;
  const sub = summary?.subscription;
  const usedPct = summary && summary.uploads_allowed > 0
    ? Math.min(100, Math.round((summary.uploads_used / summary.uploads_allowed) * 100))
    : 0;
  const hasPaidSub = !!sub && !!currentPlan && !currentPlan.is_free;
  const subscriptionBadgeLabel = sub?.cancel_at_period_end
    ? "Canceling"
    : sub?.status
      ? sub.status.replace(/_/g, " ")
      : currentPlan?.is_free
        ? "Free"
        : "Active";
  const subscriptionBadgeVariant = sub?.status === "active" || !sub ? "secondary" : "outline";

  function planCtaState(p: Plan) {
    const isCurrent = currentPlan?.id === p.id;
    if (isCurrent) return { disabled: true, label: "Your Current Plan", action: null as null | "checkout" | "change" };
    if (p.is_free) return { disabled: true, label: "Free", action: null };
    if (!p.lemon_squeezy_variant_id) return { disabled: true, label: "Unavailable", action: null };
    if (sub?.scheduled_plan_id === p.id) {
      return { disabled: true, label: "Scheduled", action: null };
    }
    if (sub?.cancel_at_period_end) {
      return { disabled: true, label: "Resume to change", action: null };
    }
    if (sub?.scheduled_plan_id) {
      return { disabled: true, label: "Change pending", action: null };
    }
    if (hasPaidSub) {
      const direction: "upgrade" | "downgrade" =
        Number(p.price_lkr) > Number(currentPlan?.price_lkr ?? 0) ? "upgrade" : "downgrade";
      return { disabled: false, label: direction === "upgrade" ? "Upgrade" : "Downgrade", action: "change" as const, direction };
    }
    return { disabled: false, label: p.cta_text, action: "checkout" as const };
  }

  return (
    <>
      <PageHeader title="Billing" description="Manage your plan, track usage, and download past receipts." />
      {!waVerified && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          Verify your WhatsApp number before subscribing.{" "}
          <Link to="/dashboard/onboarding" className="font-medium underline">Verify now</Link>.
        </div>
      )}
      {syncingCheckout && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-primary">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Syncing your payment and plan status…
        </div>
      )}

      {/* Current subscription */}
      <Card className="mb-6 shadow-elegant">
        <CardHeader><CardTitle className="text-base">Current subscription</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="font-display text-2xl font-semibold">{currentPlan?.display_name ?? "Free"}</div>
              <div className="text-sm text-muted-foreground">
                {currentPlan?.is_free
                  ? "Free forever"
                  : `LKR ${Number(currentPlan?.price_lkr ?? 0).toLocaleString()} / ${sub?.billing_cycle ?? "month"}`}
              </div>
              {sub?.current_period_end && (
                <div className="mt-1 text-xs text-muted-foreground">
                  {sub.cancel_at_period_end
                    ? `Ends on ${new Date(sub.current_period_end).toLocaleDateString()}`
                    : `Next renewal: ${new Date(sub.current_period_end).toLocaleDateString()}`}
                </div>
              )}
              {sub?.scheduled_plan_id && sub?.scheduled_plan_name && (
                <div className="mt-2 inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                  Downgrade to {sub.scheduled_plan_name} scheduled for{" "}
                  {sub.scheduled_change_at
                    ? new Date(sub.scheduled_change_at).toLocaleDateString()
                    : "your next renewal"}
                </div>
              )}
              {hasPaidSub && !sub?.cancel_at_period_end && currentPlan && (
                <p className="mt-2 max-w-md text-xs text-muted-foreground">
                  LKR {Number(currentPlan.price_lkr).toLocaleString()} /{" "}
                  {sub?.billing_cycle ?? "month"}, billed{" "}
                  {sub?.billing_cycle === "yearly" ? "yearly" : "monthly"}. Renews
                  automatically until cancelled. You can cancel anytime from this
                  page — you'll keep access until the end of your billing cycle.
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={subscriptionBadgeVariant} className="capitalize">
                {subscriptionBadgeLabel}
              </Badge>
              {hasPaidSub && !sub?.cancel_at_period_end && (
                <Button size="sm" variant="destructive" onClick={() => setConfirmCancel(true)}>
                  Cancel subscription
                </Button>
              )}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-sm">
              <span className="font-medium">Uploads this month</span>
              <span className="text-muted-foreground">
                {summary?.uploads_used ?? 0} / {summary?.uploads_allowed ?? 0}
              </span>
            </div>
            <Progress value={usedPct} />
            {summary && summary.uploads_used >= summary.uploads_allowed && summary.uploads_allowed > 0 && (
              <p className="mt-2 text-xs text-destructive">
                You've reached your monthly upload limit. Upgrade to unlock more.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Plans */}
      <h2 className="mb-4 font-display text-lg font-semibold">Plans</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const state = planCtaState(p);
          const isLoading = (loading || changeLoading) && activePlanId === p.id;
          const isCurrent = currentPlan?.id === p.id;
          return (
            <Card key={p.id} className={`shadow-elegant ${p.highlight_plan ? "border-primary" : ""} ${isCurrent ? "ring-1 ring-primary" : ""}`}>
              <CardHeader>
                <CardTitle className="text-base flex items-center justify-between">
                  {p.display_name}
                  {p.highlight_plan && <Badge>Popular</Badge>}
                </CardTitle>
                <div className="mt-1 font-display text-2xl">
                  {p.display_price_label ?? (p.is_free ? "Free" : `LKR ${Number(p.price_lkr).toLocaleString()}`)}
                </div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  {(p.display_features ?? []).map((f, i) => (
                    <li key={i} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 text-primary" />{f}</li>
                  ))}
                </ul>
                <Button
                  className="mt-5 w-full"
                  variant={isCurrent ? "secondary" : p.highlight_plan ? "default" : "outline"}
                  disabled={state.disabled || isLoading || (state.action === "checkout" && !waVerified)}
                  onClick={() => {
                    if (state.action === "checkout") {
                      setActivePlanId(p.id);
                      openCheckout(p.id);
                    } else if (state.action === "change") {
                      setActivePlanId(p.id);
                      setPending({ plan: p, direction: (state as any).direction });
                    }
                  }}
                >
                  {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : state.label}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Billing history */}
      <h2 className="mt-10 mb-4 font-display text-lg font-semibold">Billing history</h2>
      <Card className="shadow-elegant">
        <CardContent className="p-0">
          {invoices.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No invoices yet. Past receipts will appear here once you've made a payment.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Receipt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell>{inv.billing_date ? new Date(inv.billing_date).toLocaleDateString() : "—"}</TableCell>
                    <TableCell>{inv.plan_name ?? "—"}</TableCell>
                    <TableCell>LKR {Number(inv.amount_lkr).toLocaleString()}</TableCell>
                    <TableCell>
                      <Badge variant={inv.status?.toLowerCase() === "paid" ? "secondary" : "outline"}>
                        {inv.status ?? "—"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Download invoice"
                        disabled={!inv.downloadable || downloadingId === inv.id}
                        onClick={() => handleDownload(inv.id)}
                      >
                        {downloadingId === inv.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="mt-6 text-xs text-muted-foreground">
        Payments are processed securely by Lemon Squeezy. <Link to="/pricing" className="underline">View pricing page</Link>.
      </p>

      <AlertDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.direction === "upgrade" ? "Upgrade plan?" : "Downgrade plan?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.direction === "upgrade" ? (
                <>You're upgrading to <b>{pending?.plan.display_name}</b>. The change takes effect immediately, and proration is automatically calculated on your next statement.</>
              ) : (
                <>You're downgrading to <b>{pending?.plan.display_name}</b>. Your current plan benefits stay active until the end of your billing cycle, when the new plan takes over. No immediate charge.</>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={changeLoading}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmChange} disabled={changeLoading}>
              {changeLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel your subscription?</AlertDialogTitle>
            <AlertDialogDescription>
              Your subscription will stop renewing at the end of your current billing cycle
              {sub?.current_period_end && <> (<b>{new Date(sub.current_period_end).toLocaleDateString()}</b>)</>}.
              You'll keep full access until then. We'll send a WhatsApp reminder 3 days before your premium features end.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelLoading}>Keep subscription</AlertDialogCancel>
            <AlertDialogAction onClick={confirmCancellation} disabled={cancelLoading}>
              {cancelLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Yes, cancel"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
