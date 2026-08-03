import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { toast } from "sonner";
import { listPaidPlans } from "@/lib/payments/admin-config.functions";
import {
  activateLiveMode,
  runLiveModeChecks,
  type CheckResult,
  type WizardPlanMapping,
} from "@/lib/payments/live-mode-wizard.functions";

export const Route = createFileRoute("/_authenticated/_admin/admin/payments/activate-live")({
  head: () => ({ meta: [{ title: "Activate Live Mode — Memodrop admin" }] }),
  component: ActivateLivePage,
});

type Plan = { id: string; display_name: string; is_active: boolean; price_lkr: number };

function ActivateLivePage() {
  const fetchPlans = useServerFn(listPaidPlans);
  const runChecks = useServerFn(runLiveModeChecks);
  const activate = useServerFn(activateLiveMode);
  const navigate = useNavigate();

  const [plans, setPlans] = useState<Plan[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);

  // Store info
  const [storeId, setStoreId] = useState("");
  const [storeName, setStoreName] = useState("");
  const [storeUrl, setStoreUrl] = useState("");
  // API
  const [apiKey, setApiKey] = useState("");
  // Webhook
  const [webhookSecret, setWebhookSecret] = useState("");
  const [webhookEndpointUrl, setWebhookEndpointUrl] = useState(
    typeof window !== "undefined"
      ? `${window.location.origin}/api/public/webhooks/lemon-squeezy`
      : "",
  );
  // Mappings
  const [mappings, setMappings] = useState<Record<string, { productId: string; variantId: string }>>({});

  const [checks, setChecks] = useState<CheckResult[] | null>(null);
  const [allPassed, setAllPassed] = useState(false);
  const [running, setRunning] = useState(false);
  const [activating, setActivating] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const p = (await fetchPlans()) as Plan[];
        setPlans(p);
        setMappings(Object.fromEntries(p.map((pl) => [pl.id, { productId: "", variantId: "" }])));
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setLoadingPlans(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function buildPayload() {
    return {
      storeId,
      storeName,
      storeUrl,
      apiKey,
      webhookSecret,
      webhookEndpointUrl,
      mappings: plans.map<WizardPlanMapping>((p) => ({
        planId: p.id,
        planName: p.display_name,
        productId: mappings[p.id]?.productId ?? "",
        variantId: mappings[p.id]?.variantId ?? "",
      })),
    };
  }

  async function handleValidate() {
    setRunning(true);
    setChecks(null);
    setAllPassed(false);
    try {
      const res = await runChecks({ data: buildPayload() });
      setChecks(res.checks);
      setAllPassed(res.allPassed);
      if (res.allPassed) {
        toast.success("All checks passed. Ready to activate Live Mode.");
      } else {
        toast.error("Some checks failed. Review the results below.");
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  async function handleActivate() {
    setActivating(true);
    try {
      await activate({ data: buildPayload() });
      toast.success("Live Mode activated. New checkouts will use the live store.");
      navigate({ to: "/admin/payments" });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setActivating(false);
      setConfirmOpen(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <PageHeader
          title="Activate Live Mode"
          description="Switch the Lemon Squeezy provider from Test Mode to Live Mode using a guided checklist."
        />
        <Button variant="ghost" asChild>
          <Link to="/admin/payments">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Payments
          </Link>
        </Button>
      </div>

      <Alert>
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>Production credentials only</AlertTitle>
        <AlertDescription>
          Use your live Lemon Squeezy store. The current configuration will be preserved as a rollback target —
          you can return to Test Mode at any time from the Payments page.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>1. Store Information</CardTitle>
          <CardDescription>Identifies the live Lemon Squeezy store this site will use.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <Field label="Live Store ID" value={storeId} onChange={setStoreId} placeholder="e.g. 123456" />
          <Field label="Store Name" value={storeName} onChange={setStoreName} placeholder="Memodrop" />
          <Field label="Store URL" value={storeUrl} onChange={setStoreUrl} placeholder="https://memodrop.lemonsqueezy.com" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>2. API Credentials</CardTitle>
          <CardDescription>Used for all server-to-server calls to Lemon Squeezy.</CardDescription>
        </CardHeader>
        <CardContent>
          <Field label="Live API Key" value={apiKey} onChange={setApiKey} placeholder="ls_live_..." type="password" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>3. Webhook Configuration</CardTitle>
          <CardDescription>
            Paste this endpoint into Lemon Squeezy → Settings → Webhooks, then copy the signing secret here.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field
            label="Live Webhook Endpoint URL"
            value={webhookEndpointUrl}
            onChange={setWebhookEndpointUrl}
            placeholder="https://yourdomain.com/api/public/webhooks/lemon-squeezy"
          />
          <Field
            label="Live Webhook Secret"
            value={webhookSecret}
            onChange={setWebhookSecret}
            placeholder="signing secret"
            type="password"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>4. Product Mapping</CardTitle>
          <CardDescription>
            Map each paid plan to its live Product ID and Variant ID in the new store.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loadingPlans ? (
            <div className="text-sm text-muted-foreground">Loading plans…</div>
          ) : plans.length === 0 ? (
            <div className="text-sm text-muted-foreground">No paid plans found.</div>
          ) : (
            <div className="space-y-4">
              {plans.map((p) => (
                <div key={p.id} className="grid gap-3 md:grid-cols-3 items-end border-b pb-4 last:border-b-0">
                  <div>
                    <Label>Plan</Label>
                    <div className="mt-2 text-sm font-medium">{p.display_name}</div>
                  </div>
                  <Field
                    label="Live Product ID"
                    value={mappings[p.id]?.productId ?? ""}
                    onChange={(v) =>
                      setMappings((m) => ({ ...m, [p.id]: { ...m[p.id], productId: v } }))
                    }
                    placeholder="e.g. 654321"
                  />
                  <Field
                    label="Live Variant ID"
                    value={mappings[p.id]?.variantId ?? ""}
                    onChange={(v) =>
                      setMappings((m) => ({ ...m, [p.id]: { ...m[p.id], variantId: v } }))
                    }
                    placeholder="e.g. 987654"
                  />
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>5. Validation</CardTitle>
          <CardDescription>
            Run the checklist against the Lemon Squeezy API. All checks must pass before activation is allowed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button onClick={handleValidate} disabled={running}>
            {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Run validation checks
          </Button>
          {checks && (
            <ul className="space-y-2">
              {checks.map((c) => (
                <li key={c.id} className="flex items-start gap-2 text-sm">
                  {c.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 text-destructive shrink-0" />
                  )}
                  <div>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-muted-foreground">{c.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-3">
        <Button variant="outline" asChild>
          <Link to="/admin/payments">Cancel</Link>
        </Button>
        <Button
          variant="default"
          disabled={!allPassed || activating}
          onClick={() => setConfirmOpen(true)}
        >
          {activating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Activate Live Mode
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Activate Live Mode now?</AlertDialogTitle>
            <AlertDialogDescription>
              All new checkout sessions and webhook validation will switch to the live store{" "}
              <strong>{storeName}</strong>. The current configuration will remain available as a rollback target.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={activating}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleActivate} disabled={activating}>
              {activating ? "Activating…" : "Yes, activate Live Mode"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Input
        value={value}
        type={type}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
    </div>
  );
}
