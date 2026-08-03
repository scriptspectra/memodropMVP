import { createFileRoute, Link as RouterLink } from "@tanstack/react-router";
import { getRollbackTarget, rollbackToTestMode } from "@/lib/payments/live-mode-wizard.functions";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/admin/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Pencil, Plus, Power, RefreshCw, TestTube, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  activateProviderConfig,
  createProviderConfig,
  deleteProductMapping,
  listPaidPlans,
  listPaymentAuditLog,
  listProductMappings,
  listProviderConfigs,
  testProviderConfig,
  updateProviderConfig,
  upsertProductMapping,
  type AdminAuditLogEntry,
  type AdminProductMapping,
  type AdminProviderConfig,
  type TestConnectionResult,
} from "@/lib/payments/admin-config.functions";

export const Route = createFileRoute("/_authenticated/_admin/admin/payments")({
  head: () => ({ meta: [{ title: "Payments — Memodrop admin" }] }),
  component: PaymentsPage,
});

type Plan = { id: string; display_name: string; is_active: boolean; price_lkr: number };

function PaymentsPage() {
  const fetchConfigs = useServerFn(listProviderConfigs);
  const fetchMappings = useServerFn(listProductMappings);
  const fetchPlans = useServerFn(listPaidPlans);
  const fetchAudit = useServerFn(listPaymentAuditLog);

  const [configs, setConfigs] = useState<AdminProviderConfig[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [audit, setAudit] = useState<AdminAuditLogEntry[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [mappings, setMappings] = useState<AdminProductMapping[]>([]);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminProviderConfig | null>(null);
  const [activateTarget, setActivateTarget] = useState<AdminProviderConfig | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const runTest = useServerFn(testProviderConfig);

  async function handleTest(c: AdminProviderConfig) {
    setTestingId(c.id);
    try {
      const result = await runTest({ data: { configId: c.id } });
      setTestResult(result);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTestingId(null);
    }
  }

  async function refresh() {
    setLoading(true);
    try {
      const [c, p, a] = await Promise.all([fetchConfigs(), fetchPlans(), fetchAudit()]);
      setConfigs(c);
      setPlans(p as Plan[]);
      setAudit(a);
      if (!selectedConfigId && c.length) setSelectedConfigId(c[0].id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function refreshMappings(configId: string) {
    try {
      const m = await fetchMappings({ data: { configId } });
      setMappings(m);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedConfigId) refreshMappings(selectedConfigId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConfigId]);

  const activeConfig = configs.find((c) => c.is_active) ?? null;
  const selectedConfig = configs.find((c) => c.id === selectedConfigId) ?? null;
  const mappedPlanIds = new Set(mappings.map((m) => m.internal_plan_id));
  const unmappedActivePaidPlans = plans.filter((p) => p.is_active && !mappedPlanIds.has(p.id));

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <PageHeader
          title="Payments"
          description="Manage Lemon Squeezy stores, switch between them, and map plans to store variants."
        />
        <LiveModeControls onChanged={refresh} activeIsTest={activeConfig?.test_mode ?? false} />
      </div>


      {/* Active store summary */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Active store</CardTitle>
            <CardDescription>
              All new checkouts use this store. Existing subscriptions remain tied to the store
              that created them.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw className="h-4 w-4 mr-2" /> Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {activeConfig ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <Row label="Label" value={activeConfig.label} />
              <Row label="Store ID" value={activeConfig.lemon_squeezy_store_id || "(env)"} />
              <Row label="API key" value={activeConfig.api_key_masked || "(env)"} />
              <Row label="Webhook secret" value={activeConfig.webhook_secret_masked || "(env)"} />
              <Row
                label="Mode"
                value={
                  <Badge variant={activeConfig.test_mode ? "secondary" : "default"}>
                    {activeConfig.test_mode ? "Test" : "Live"}
                  </Badge>
                }
              />
              <Row
                label="Source"
                value={
                  activeConfig.uses_env_fallback ? (
                    <Badge variant="outline">Environment fallback</Badge>
                  ) : (
                    <Badge variant="outline">Database</Badge>
                  )
                }
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No active configuration.</p>
          )}
        </CardContent>
      </Card>

      {/* Stores list */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Stores</CardTitle>
            <CardDescription>Add a new approved store, edit credentials, or switch which one is active.</CardDescription>
          </div>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4 mr-2" /> Add store
          </Button>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4">Label</th>
                  <th className="py-2 pr-4">Store ID</th>
                  <th className="py-2 pr-4">API key</th>
                  <th className="py-2 pr-4">Webhook</th>
                  <th className="py-2 pr-4">Mode</th>
                  <th className="py-2 pr-4">Active</th>
                  <th className="py-2 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {configs.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-b cursor-pointer hover:bg-muted/40 ${selectedConfigId === c.id ? "bg-muted/30" : ""}`}
                    onClick={() => setSelectedConfigId(c.id)}
                  >
                    <td className="py-2 pr-4 font-medium">{c.label}</td>
                    <td className="py-2 pr-4">{c.lemon_squeezy_store_id || "(env)"}</td>
                    <td className="py-2 pr-4 font-mono text-xs">
                      {c.api_key_masked || (c.uses_env_fallback ? "(env)" : "—")}
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs">
                      {c.webhook_secret_masked || (c.uses_env_fallback ? "(env)" : "—")}
                    </td>
                    <td className="py-2 pr-4">
                      <Badge variant={c.test_mode ? "secondary" : "default"}>
                        {c.test_mode ? "Test" : "Live"}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4">
                      {c.is_active ? <Badge>Active</Badge> : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="py-2 pr-4 text-right space-x-1" onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleTest(c)}
                        disabled={testingId === c.id}
                        title="Test connection"
                      >
                        <TestTube className="h-4 w-4 mr-1" />
                        {testingId === c.id ? "Testing…" : "Test"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setSelectedConfigId(c.id);
                          setTimeout(() => {
                            document
                              .getElementById("mappings-editor")
                              ?.scrollIntoView({ behavior: "smooth", block: "start" });
                          }, 50);
                        }}
                      >
                        Map plans
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditTarget(c)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      {!c.is_active && (
                        <Button size="sm" variant="outline" onClick={() => setActivateTarget(c)}>
                          <Power className="h-4 w-4 mr-1" /> Activate
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {!configs.length && !loading && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-muted-foreground">
                      No stores yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Product mappings */}
      {selectedConfig && (
        <Card id="mappings-editor">
          <CardHeader>
            <CardTitle>Product mappings — {selectedConfig.label}</CardTitle>
            <CardDescription>
              Map each Memodrop plan to the corresponding Lemon Squeezy variant in this store.
              {unmappedActivePaidPlans.length > 0 && (
                <span className="block mt-2 text-destructive">
                  ⚠ {unmappedActivePaidPlans.length} active paid plan
                  {unmappedActivePaidPlans.length === 1 ? "" : "s"} not yet mapped:&nbsp;
                  {unmappedActivePaidPlans.map((p) => p.display_name).join(", ")}
                </span>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MappingsEditor
              configId={selectedConfig.id}
              plans={plans}
              mappings={mappings}
              onChanged={() => refreshMappings(selectedConfig.id)}
            />
          </CardContent>
        </Card>
      )}

      {/* Audit log */}
      <Card>
        <CardHeader>
          <CardTitle>Audit log</CardTitle>
          <CardDescription>Last 50 changes to payment configuration.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4">When</th>
                  <th className="py-2 pr-4">Who</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">From</th>
                  <th className="py-2 pr-4">To</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id} className="border-b">
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {new Date(a.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 pr-4">{a.actor_email ?? "—"}</td>
                    <td className="py-2 pr-4">
                      <Badge variant="outline">{a.action}</Badge>
                    </td>
                    <td className="py-2 pr-4">{a.previous_label ?? "—"}</td>
                    <td className="py-2 pr-4">{a.new_label ?? "—"}</td>
                  </tr>
                ))}
                {!audit.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted-foreground">
                      No changes yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Dialogs */}
      <AddStoreDialog open={addOpen} onOpenChange={setAddOpen} onCreated={refresh} />
      <EditStoreDialog
        target={editTarget}
        onClose={() => setEditTarget(null)}
        onSaved={refresh}
      />
      <ActivateConfirm
        target={activateTarget}
        onClose={() => setActivateTarget(null)}
        onActivated={refresh}
        unmappedCount={unmappedActivePaidPlans.length}
      />
      <TestResultDialog result={testResult} onClose={() => setTestResult(null)} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-32 shrink-0 text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

// ─── Mapping editor ─────────────────────────────────────────────────────────

function MappingsEditor({
  configId,
  plans,
  mappings,
  onChanged,
}: {
  configId: string;
  plans: Plan[];
  mappings: AdminProductMapping[];
  onChanged: () => void;
}) {
  const upsert = useServerFn(upsertProductMapping);
  const remove = useServerFn(deleteProductMapping);
  const byPlan = new Map(mappings.map((m) => [m.internal_plan_id, m]));

  const [draft, setDraft] = useState<Record<string, { variantId: string; productId: string }>>({});

  function getDraft(planId: string) {
    const existing = byPlan.get(planId);
    return (
      draft[planId] ?? {
        variantId: existing?.lemon_squeezy_variant_id ?? "",
        productId: existing?.lemon_squeezy_product_id ?? "",
      }
    );
  }

  async function save(planId: string) {
    const d = getDraft(planId);
    if (!d.variantId.trim()) {
      toast.error("Variant ID required");
      return;
    }
    try {
      await upsert({
        data: {
          configId,
          planId,
          variantId: d.variantId.trim(),
          productId: d.productId.trim() || undefined,
        },
      });
      toast.success("Mapping saved");
      setDraft((prev) => {
        const { [planId]: _drop, ...rest } = prev;
        return rest;
      });
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function del(id: string) {
    try {
      await remove({ data: { id } });
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-2 pr-4">Plan</th>
            <th className="py-2 pr-4">Variant ID *</th>
            <th className="py-2 pr-4">Product ID</th>
            <th className="py-2 pr-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {plans.map((p) => {
            const m = byPlan.get(p.id);
            const d = getDraft(p.id);
            return (
              <tr key={p.id} className="border-b">
                <td className="py-2 pr-4">
                  <div className="font-medium">{p.display_name}</div>
                  {!p.is_active && (
                    <Badge variant="outline" className="mt-1">
                      inactive
                    </Badge>
                  )}
                </td>
                <td className="py-2 pr-4">
                  <Input
                    value={d.variantId}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        [p.id]: { ...getDraft(p.id), variantId: e.target.value },
                      }))
                    }
                    className="h-8 w-40"
                  />
                </td>
                <td className="py-2 pr-4">
                  <Input
                    value={d.productId}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        [p.id]: { ...getDraft(p.id), productId: e.target.value },
                      }))
                    }
                    className="h-8 w-40"
                  />
                </td>
                <td className="py-2 pr-4 text-right space-x-1">
                  <Button size="sm" onClick={() => save(p.id)}>
                    Save
                  </Button>
                  {m && (
                    <Button size="sm" variant="ghost" onClick={() => del(m.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ─── Dialogs ────────────────────────────────────────────────────────────────

function AddStoreDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const create = useServerFn(createProviderConfig);
  const [label, setLabel] = useState("");
  const [storeId, setStoreId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [testMode, setTestMode] = useState(false);
  const [saving, setSaving] = useState(false);

  function reset() {
    setLabel("");
    setStoreId("");
    setApiKey("");
    setSecret("");
    setTestMode(false);
  }

  async function submit() {
    setSaving(true);
    try {
      await create({
        data: { label, storeId, apiKey, webhookSecret: secret, testMode },
      });
      toast.success("Store added");
      reset();
      onOpenChange(false);
      onCreated();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Lemon Squeezy store</DialogTitle>
          <DialogDescription>
            Stores are added inactive. Activate after mapping all paid plans.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Label" value={label} onChange={setLabel} placeholder="e.g. Memodrop main" />
          <Field label="Store ID" value={storeId} onChange={setStoreId} />
          <Field label="API key" value={apiKey} onChange={setApiKey} type="password" />
          <Field label="Webhook secret" value={secret} onChange={setSecret} type="password" />
          <div className="flex items-center gap-3">
            <Switch checked={testMode} onCheckedChange={setTestMode} />
            <Label>Test mode</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            Add store
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditStoreDialog({
  target,
  onClose,
  onSaved,
}: {
  target: AdminProviderConfig | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const update = useServerFn(updateProviderConfig);
  const [label, setLabel] = useState("");
  const [storeId, setStoreId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [testMode, setTestMode] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (target) {
      setLabel(target.label);
      setStoreId(target.lemon_squeezy_store_id ?? "");
      setApiKey("");
      setSecret("");
      setTestMode(target.test_mode);
    }
  }, [target]);

  async function submit() {
    if (!target) return;
    setSaving(true);
    try {
      await update({
        data: {
          id: target.id,
          label,
          storeId,
          apiKey: apiKey || undefined,
          webhookSecret: secret || undefined,
          testMode,
        },
      });
      toast.success("Store updated");
      onClose();
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit store</DialogTitle>
          <DialogDescription>
            Leave API key / webhook secret blank to keep existing values.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Label" value={label} onChange={setLabel} />
          <Field label="Store ID" value={storeId} onChange={setStoreId} />
          <Field
            label={`API key${target?.has_api_key ? ` (current: ${target.api_key_masked})` : ""}`}
            value={apiKey}
            onChange={setApiKey}
            type="password"
            placeholder="Leave blank to keep"
          />
          <Field
            label={`Webhook secret${target?.has_webhook_secret ? ` (current: ${target.webhook_secret_masked})` : ""}`}
            value={secret}
            onChange={setSecret}
            type="password"
            placeholder="Leave blank to keep"
          />
          <div className="flex items-center gap-3">
            <Switch checked={testMode} onCheckedChange={setTestMode} />
            <Label>Test mode</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saving}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ActivateConfirm({
  target,
  onClose,
  onActivated,
  unmappedCount,
}: {
  target: AdminProviderConfig | null;
  onClose: () => void;
  onActivated: () => void;
  unmappedCount: number;
}) {
  const activate = useServerFn(activateProviderConfig);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (!target) return;
    setBusy(true);
    try {
      await activate({ data: { id: target.id } });
      toast.success(`Activated ${target.label}`);
      onClose();
      onActivated();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Activate {target?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            All new checkouts will use this store. Existing subscriptions stay tied to the store
            that created them and continue to renew/cancel normally.
            {unmappedCount > 0 && (
              <span className="block mt-2 text-destructive">
                ⚠ {unmappedCount} active paid plan{unmappedCount === 1 ? "" : "s"} are not mapped
                in the currently selected store. Activating a different store does not affect
                those mappings, but make sure the new active store has every paid plan mapped
                before customers try to buy.
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={busy}>
            Activate
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Field({
  label,
  value,
  onChange,
  type,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        placeholder={placeholder}
      />
    </div>
  );
}

function LiveModeControls({
  onChanged,
  activeIsTest,
}: {
  onChanged: () => void;
  activeIsTest: boolean;
}) {
  const fetchTarget = useServerFn(getRollbackTarget);
  const doRollback = useServerFn(rollbackToTestMode);
  const [target, setTarget] = useState<{ label: string; test_mode: boolean } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetchTarget();
        if (r.available) setTarget({ label: r.target.label, test_mode: r.target.test_mode });
        else setTarget(null);
      } catch {
        setTarget(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRollback() {
    setBusy(true);
    try {
      await doRollback();
      toast.success(`Restored previous configuration: ${target?.label ?? ""}`);
      setConfirmOpen(false);
      onChanged();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <Button asChild>
        <RouterLink to="/admin/payments/activate-live">Activate Live Mode</RouterLink>
      </Button>
      {target && !activeIsTest && (
        <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
          Return to Test Mode
        </Button>
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Return to previous configuration?</AlertDialogTitle>
            <AlertDialogDescription>
              This will instantly reactivate <strong>{target?.label}</strong>
              {target?.test_mode ? " (Test Mode)" : " (Live Mode)"}. New checkouts will use it
              immediately. Existing subscriptions are unaffected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRollback} disabled={busy}>
              {busy ? "Restoring…" : "Yes, restore"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TestResultDialog({
  result,
  onClose,
}: {
  result: TestConnectionResult | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!result} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Connection test — {result?.configLabel}{" "}
            {result?.configTestMode ? "(Test Mode)" : "(Live Mode)"}
          </DialogTitle>
          <DialogDescription>
            {result?.ok
              ? "All checks passed. Checkouts for this store should work."
              : "One or more checks failed. Fix the items below, then re-test."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 max-h-[60vh] overflow-y-auto">
          {result?.checks.map((c, i) => (
            <div key={i} className="flex items-start gap-3 rounded-md border p-3">
              {c.ok ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600 mt-0.5" />
              ) : (
                <XCircle className="h-5 w-5 shrink-0 text-destructive mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="font-medium text-sm">{c.label}</div>
                <div className="text-sm text-muted-foreground">{c.detail}</div>
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
