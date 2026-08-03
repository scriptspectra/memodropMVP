import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { PageHeader } from "@/components/admin/page-header";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, ArrowRightLeft, FileText, Loader2, Lock, Plus, QrCode, RefreshCcw, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  createWaSession,
  deleteWaSession,
  fetchWaQr,
  fetchWaSessionLogs,
  listWaNumbers,
  migrateWaUsers,
  recreateWaSession,
  setWaNumberStatus,
  syncWaSession,
} from "@/lib/api/wasender.functions";
import {
  acknowledgeAdminAlert,
  listAdminAlerts,
} from "@/lib/api/admin-alerts.functions";


export const Route = createFileRoute("/_authenticated/_admin/admin/whatsapp-numbers")({
  head: () => ({ meta: [{ title: "WhatsApp numbers — Memodrop admin" }] }),
  component: WaNumbersPage,
});

type Row = Awaited<ReturnType<typeof listWaNumbers>>[number];

const statusBadge: Record<string, string> = {
  connected: "secondary",
  connecting: "outline",
  disconnected: "outline",
  unknown: "outline",
};

function WaNumbersPage() {
  const load = useServerFn(listWaNumbers);
  const create = useServerFn(createWaSession);
  const sync = useServerFn(syncWaSession);
  const fetchQr = useServerFn(fetchWaQr);
  const del = useServerFn(deleteWaSession);
  const setStatus = useServerFn(setWaNumberStatus);
  const recreate = useServerFn(recreateWaSession);
  const migrate = useServerFn(migrateWaUsers);
  const loadAlerts = useServerFn(listAdminAlerts);
  const ackAlert = useServerFn(acknowledgeAdminAlert);

  const [rows, setRows] = useState<Row[]>([]);
  const [alerts, setAlerts] = useState<Awaited<ReturnType<typeof listAdminAlerts>>>([]);
  const [creating, setCreating] = useState(false);
  const [qrFor, setQrFor] = useState<Row | null>(null);
  const [logsFor, setLogsFor] = useState<Row | null>(null);
  const [migrateFrom, setMigrateFrom] = useState<Row | null>(null);

  const refresh = async () => {
    const [r, a] = await Promise.all([load(), loadAlerts()]);
    setRows(r);
    setAlerts(a);
  };
  useEffect(() => { refresh(); }, []);

  return (
    <>
      <PageHeader
        title="WhatsApp numbers"
        description="Bot numbers connected through WaSenderAPI. Create a session, scan the QR with the phone you want to use, and it gets assigned automatically."
        action={<Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" />New session</Button>}
      />
      {alerts.length > 0 && (
        <Card className="mb-4 border-destructive/40 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            Recent alerts ({alerts.length})
          </div>
          <ul className="space-y-2">
            {alerts.map((al) => (
              <li key={al.id} className="flex items-start justify-between gap-3 text-sm">
                <div>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        (al.severity === "critical"
                          ? "destructive"
                          : al.severity === "warning"
                            ? "outline"
                            : "secondary") as any
                      }
                    >
                      {al.severity}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{al.kind}</span>
                    <span className="text-xs text-muted-foreground">
                      · {new Date(al.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1">{al.message}</div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await ackAlert({ data: { id: al.id } })
                      .then(() => toast.success("Acknowledged"))
                      .catch((e) => toast.error(String(e)));
                    refresh();
                  }}
                >
                  Acknowledge
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-4">

        {rows.map((n) => {
          const pct = Math.min(100, Math.round((n.current_user_count / Math.max(1, n.max_user_capacity)) * 100));
          const isPending = n.phone_number.startsWith("pending-");
          const highCapacity = pct >= 80;
          const lifecycle = (n.status ?? "active") as string;
          const lifecycleVariant =
            lifecycle === "active" ? "secondary"
            : lifecycle === "restricted" ? "destructive"
            : lifecycle === "migrated" ? "outline"
            : "outline";
          return (
            <Card key={n.id} className="p-5 shadow-elegant">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-display text-lg">{isPending ? "Awaiting QR scan" : n.phone_number}</div>
                    <Badge variant={(statusBadge[n.connection_status ?? "unknown"] ?? "outline") as any}>
                      {n.connection_status ?? "unknown"}
                    </Badge>
                    <Badge variant={lifecycleVariant as any}>{lifecycle}</Badge>
                    {highCapacity && (
                      <Badge className="bg-yellow-400 text-yellow-950 hover:bg-yellow-400">
                        <AlertTriangle className="mr-1 h-3 w-3" />{pct}% full
                      </Badge>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Session #{n.wasender_instance_id ?? "—"} · synced {n.last_synced_at ? new Date(n.last_synced_at).toLocaleString() : "never"}
                  </div>
                  {n.notes && <p className="mt-2 max-w-xl text-sm text-muted-foreground">{n.notes}</p>}
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="outline" onClick={async () => {
                    await sync({ data: { waNumberId: n.id } }).then(() => toast.success("Synced")).catch((e) => toast.error(String(e)));
                    refresh();
                  }}>
                    <RefreshCw className="mr-1 h-3 w-3" />Sync
                  </Button>
                  <Button size="sm" variant="outline" onClick={async () => {
                    const r = await fetchQr({ data: { waNumberId: n.id } }).catch((e) => { toast.error(String(e)); return null; });
                    if (r) setQrFor({ ...n, qr_code: r.qr ?? n.qr_code });
                  }}>
                    <QrCode className="mr-1 h-3 w-3" />QR
                  </Button>
                  <Button size="sm" variant="outline" title="View WaSender session activity log (disconnect reasons, status changes, QR refreshes)" onClick={() => setLogsFor(n)}>
                    <FileText className="mr-1 h-3 w-3" />Logs
                  </Button>
                  <Button
                    size="sm"
                    variant={n.connection_status === "missing" ? "default" : "outline"}
                    title="Create a fresh WaSender session for this phone — all assigned users stay on this row"
                    onClick={async () => {
                      const msg = `Create a brand-new WaSender session for ${n.phone_number}? All ${n.current_user_count} assigned users stay on this row — no migration needed. You'll need to scan a new QR with the same phone.`;
                      if (!confirm(msg)) return;
                      try {
                        await recreate({ data: { waNumberId: n.id } });
                        toast.success("New session created — scan the QR now");
                        await refresh();
                        const q = await fetchQr({ data: { waNumberId: n.id, force: true } }).catch(() => null);
                        setQrFor({ ...n, qr_code: q?.qr ?? null });
                      } catch (e: any) {
                        toast.error(e?.message ?? String(e));
                      }
                    }}
                  >
                    <RefreshCcw className="mr-1 h-3 w-3" />Recreate
                  </Button>
                  {lifecycle === "active" && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      if (!confirm("Mark this number as restricted? New users will stop being assigned to it.")) return;
                      await setStatus({ data: { waNumberId: n.id, status: "restricted" } })
                        .then(() => toast.success("Marked as restricted"))
                        .catch((e) => toast.error(String(e)));
                      refresh();
                    }}>
                      <Lock className="mr-1 h-3 w-3" />Mark restricted
                    </Button>
                  )}
                  {lifecycle === "restricted" && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setMigrateFrom(n)}>
                        <ArrowRightLeft className="mr-1 h-3 w-3" />Migrate users
                      </Button>
                      <Button size="sm" variant="ghost" onClick={async () => {
                        await setStatus({ data: { waNumberId: n.id, status: "active" } })
                          .then(() => toast.success("Reactivated"))
                          .catch((e) => toast.error(String(e)));
                        refresh();
                      }}>
                        Reactivate
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={n.current_user_count > 0}
                    title={n.current_user_count > 0 ? "Migrate assigned users first" : "Delete session"}
                    onClick={async () => {
                      if (!confirm("Delete this session at WaSender and remove the number? Make sure all users have been migrated.")) return;
                      await del({ data: { waNumberId: n.id } }).then(() => toast.success("Deleted")).catch((e) => toast.error(e?.message || String(e)));
                      refresh();
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
              <div className="mt-4">
                <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                  <span>Capacity</span><span>{n.current_user_count} / {n.max_user_capacity} ({pct}%)</span>
                </div>
                <Progress value={pct} />
              </div>
            </Card>
          );
        })}
        {rows.length === 0 && <div className="text-sm text-muted-foreground">No numbers yet. Click <strong>New session</strong> to create one and scan the QR with your bot phone.</div>}
      </div>

      <MigrateDialog
        from={migrateFrom}
        rows={rows}
        onClose={() => setMigrateFrom(null)}
        onConfirm={async (toId) => {
          if (!migrateFrom) return;
          try {
            const res = await migrate({ data: { fromWaNumberId: migrateFrom.id, toWaNumberId: toId } });
            toast.success(`Migrated ${res.migrated} users · notified ${res.notified}`);
            setMigrateFrom(null);
            refresh();
          } catch (e: any) {
            toast.error(e.message ?? String(e));
          }
        }}
      />


      <CreateDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreate={async (vals) => {
          try {
            const res = await create({ data: vals });
            toast.success("Session created — scan the QR now");
            setCreating(false);
            await refresh();
            const r = rows.find((x) => x.id === res.row.id) ?? (await load()).find((x) => x.id === res.row.id) ?? null;
            if (r) {
              const q = await fetchQr({ data: { waNumberId: res.row.id } });
              setQrFor({ ...r, qr_code: q.qr ?? null });
            }
          } catch (e: any) {
            toast.error(e.message ?? String(e));
          }
        }}
      />

      <QrDialog
        row={qrFor}
        onClose={() => setQrFor(null)}
        onRefresh={async () => {
          if (!qrFor) return;
          const q = await fetchQr({ data: { waNumberId: qrFor.id, force: true } });
          setQrFor({ ...qrFor, qr_code: q.qr ?? null });
          refresh();
        }}
      />

      <LogsDialog row={logsFor} onClose={() => setLogsFor(null)} />
    </>
  );
}

function LogsDialog({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const fetchLogs = useServerFn(fetchWaSessionLogs);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchWaSessionLogs>> | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async (p: number) => {
    if (!row) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await fetchLogs({ data: { waNumberId: row.id, page: p, perPage: 30 } });
      setData(res);
      setPage(res.currentPage);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (row) {
      setData(null);
      setPage(1);
      load(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id]);

  const statusVariant = (s?: string | null) => {
    if (!s) return "outline";
    if (s === "connected") return "secondary";
    if (s === "need_scan" || s === "logged_out" || s === "disconnected") return "destructive";
    return "outline";
  };

  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Session logs {row ? `· ${row.phone_number}` : ""}</DialogTitle>
          <DialogDescription>
            Activity log from WaSender for this session. Look at the most recent <code>status_change</code> /
            <code> session_restarted</code> rows to see why the number dropped into <code>need_scan</code>.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto rounded border">
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </div>
          ) : err ? (
            <div className="p-4 text-sm text-destructive">{err}</div>
          ) : !data || data.entries.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">No log entries.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/50 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left">When</th>
                  <th className="px-3 py-2 text-left">Event</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-left">Detail</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id} className="border-t align-top">
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                      {new Date(e.occurred_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{e.event_type}</td>
                    <td className="px-3 py-2">
                      {e.status ? (
                        <Badge variant={statusVariant(e.status) as any}>{e.status}</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {e.reason || e.message || ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
          <div className="text-xs text-muted-foreground">
            {data ? `Page ${data.currentPage} of ${data.lastPage} · ${data.total} entries` : ""}
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={loading || page <= 1}
              onClick={() => load(page - 1)}
            >
              Prev
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={loading || !data || page >= data.lastPage}
              onClick={() => load(page + 1)}
            >
              Next
            </Button>
            <Button size="sm" variant="outline" disabled={loading} onClick={() => load(page)}>
              <RefreshCw className="mr-1 h-3 w-3" />Refresh
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


function CreateDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (v: { label: string; phoneNumber: string; maxCapacity: number; notes?: string }) => Promise<void> }) {
  const [label, setLabel] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [cap, setCap] = useState(500);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const phoneValid = /^\+?[1-9]\d{7,14}$/.test(phoneNumber.trim());
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>New WaSender session</DialogTitle>
          <DialogDescription>Enter the WhatsApp number that will be connected to this bot session.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="space-y-1.5"><Label>Internal label</Label><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="memodrop-bot-1" /></div>
          <div className="space-y-1.5">
            <Label>Phone number</Label>
            <Input value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} placeholder="+9477XXXXXXXX" />
            <p className="text-xs text-muted-foreground">International format (E.164). This is the WhatsApp number you'll link via QR.</p>
          </div>
          <div className="space-y-1.5"><Label>Max users</Label><Input type="number" value={cap} onChange={(e) => setCap(Number(e.target.value))} /></div>
          <div className="space-y-1.5"><Label>Notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button disabled={busy || label.length < 2 || !phoneValid} onClick={async () => {
            setBusy(true);
            await onCreate({ label, phoneNumber: phoneNumber.trim(), maxCapacity: cap, notes: notes || undefined });
            setBusy(false);
          }}>
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QrDialog({ row, onClose, onRefresh }: { row: Row | null; onClose: () => void; onRefresh: () => void }) {
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    const qr = row?.qr_code;
    if (!qr) {
      setQrImage(null);
      return;
    }
    if (qr.startsWith("data:image/")) {
      setQrImage(qr);
      return;
    }
    QRCode.toDataURL(qr, { width: 256, margin: 1 })
      .then((url) => {
        if (active) setQrImage(url);
      })
      .catch(() => {
        if (active) setQrImage(null);
      });
    return () => {
      active = false;
    };
  }, [row?.qr_code]);

  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Scan to connect</DialogTitle>
          <DialogDescription>Scan this code from WhatsApp linked devices to activate the session.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3 py-2">
          {qrImage ? (
            <img src={qrImage} alt="QR" className="h-64 w-64 rounded border" />
          ) : (
            <div className="flex h-64 w-64 items-center justify-center rounded border text-sm text-muted-foreground">
              No QR yet — try refresh
            </div>
          )}
          <p className="text-center text-xs text-muted-foreground">
            Open WhatsApp on your bot phone → Linked devices → Link a device, then scan.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={refreshing} onClick={async () => {
            setRefreshing(true);
            setQrImage(null);
            try { await onRefresh(); } catch (e: any) { toast.error(e?.message ?? String(e)); }
            setRefreshing(false);
          }}>
            {refreshing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
            Refresh QR
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MigrateDialog({
  from,
  rows,
  onClose,
  onConfirm,
}: {
  from: Row | null;
  rows: Row[];
  onClose: () => void;
  onConfirm: (toWaNumberId: string) => Promise<void>;
}) {
  const [toId, setToId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const targets = rows.filter(
    (r) => r.id !== from?.id && (r.status ?? "active") === "active",
  );
  useEffect(() => {
    setToId("");
  }, [from?.id]);
  return (
    <Dialog open={!!from} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Migrate users to another number</DialogTitle>
          <DialogDescription>
            Re-points every user currently on{" "}
            <strong>{from?.phone_number ?? "this number"}</strong> ({from?.current_user_count ?? 0} users) to the target,
            notifies each one from the new number, and marks the source as migrated.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>Target active number</Label>
          <Select value={toId} onValueChange={setToId}>
            <SelectTrigger>
              <SelectValue placeholder="Choose a target number…" />
            </SelectTrigger>
            <SelectContent>
              {targets.map((t) => {
                const remaining = (t.max_user_capacity ?? 0) - (t.current_user_count ?? 0);
                return (
                  <SelectItem key={t.id} value={t.id}>
                    {t.phone_number} — {remaining} slots free
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {targets.length === 0 && (
            <p className="text-xs text-destructive">No active target numbers available.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            disabled={busy || !toId}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(toId);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Migrate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
