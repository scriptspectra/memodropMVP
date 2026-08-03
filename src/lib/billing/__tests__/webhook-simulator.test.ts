// In-process simulator for the Lemon Squeezy webhook handler.
//
// We import the route module directly, build a Request with a real
// HMAC-signed body, and stub `@/integrations/supabase/client.server` so the
// dispatch path runs end-to-end without touching any real DB.
//
// Asserts the contracts that matter:
//   - duplicate delivery is idempotent (handler runs once)
//   - out-of-order updates don't revive a terminally-expired sub
//   - invalid signature is rejected
//   - dispatch errors return 5xx so Lemon Squeezy retries

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const WEBHOOK_SECRET = "test-secret-for-simulator";
process.env.LEMONSQUEEZY_WEBHOOK_SECRET = WEBHOOK_SECRET;

// ── Stub Supabase admin client ────────────────────────────────────────────

type TableLog = {
  inserts: any[];
  updates: any[];
  upserts: any[];
  selects: any[];
};

function makeStub() {
  const tables: Record<string, TableLog> = {};
  // Per-event_id state for the webhook_events idempotency dance.
  const eventStore = new Map<string, { processed_at: string | null; attempts: number }>();
  // Per-subscription state for the out-of-order guard.
  const subStore = new Map<string, { status: string; updated_at: string; billing_status: string }>();

  function logFor(table: string): TableLog {
    if (!tables[table]) tables[table] = { inserts: [], updates: [], upserts: [], selects: [] };
    return tables[table];
  }

  function builder(table: string) {
    let filters: Record<string, any> = {};
    const b: any = {
      select(_cols?: string) {
        logFor(table).selects.push({ cols: _cols, filters: { ...filters } });
        return b;
      },
      eq(col: string, val: any) {
        filters[col] = val;
        return b;
      },
      ilike(col: string, val: any) { filters[col] = val; return b; },
      lte(col: string, val: any) { filters[`${col}__lte`] = val; return b; },
      gte(col: string, val: any) { filters[`${col}__gte`] = val; return b; },
      in(col: string, val: any) { filters[`${col}__in`] = val; return b; },
      order() { return b; },
      limit() { return b; },
      async maybeSingle() {
        if (table === "webhook_events") {
          const key = filters.event_id;
          const row = key ? eventStore.get(key) ?? null : null;
          return { data: row, error: null };
        }
        if (table === "subscriptions" && filters.lemon_squeezy_subscription_id) {
          const row = subStore.get(filters.lemon_squeezy_subscription_id) ?? null;
          return { data: row, error: null };
        }
        return { data: null, error: null };
      },
      insert(row: any) {
        logFor(table).inserts.push(row);
        if (table === "webhook_events") {
          if (eventStore.has(row.event_id)) {
            return Promise.resolve({ data: null, error: { code: "23505" } });
          }
          eventStore.set(row.event_id, { processed_at: null, attempts: row.attempts ?? 1 });
        }
        return Promise.resolve({ data: null, error: null });
      },
      update(patch: any) {
        const updateFilters: Record<string, any> = { ...filters };
        const op = { patch, filters: updateFilters };
        logFor(table).updates.push(op);
        const apply = () => {
          if (table === "webhook_events" && updateFilters.event_id) {
            const cur = eventStore.get(updateFilters.event_id);
            if (cur) eventStore.set(updateFilters.event_id, { ...cur, ...patch });
          }
          if (table === "subscriptions" && updateFilters.lemon_squeezy_subscription_id) {
            const cur = subStore.get(updateFilters.lemon_squeezy_subscription_id) ?? {
              status: "active", updated_at: "1970-01-01T00:00:00Z", billing_status: "active",
            };
            subStore.set(updateFilters.lemon_squeezy_subscription_id, { ...cur, ...patch });
          }
        };
        const eqChain: any = {
          eq(col: string, val: any) { updateFilters[col] = val; return eqChain; },
          in(col: string, val: any) { updateFilters[`${col}__in`] = val; return eqChain; },
          catch: (fn: any) => { apply(); return Promise.resolve({ error: null }).catch(fn); },
          then: (fn: any) => { apply(); return Promise.resolve({ error: null }).then(fn); },
        };
        return eqChain;
      },
      upsert(row: any) {
        logFor(table).upserts.push(row);
        if (table === "subscriptions") {
          subStore.set(row.lemon_squeezy_subscription_id, {
            status: row.status,
            updated_at: row.updated_at,
            billing_status: row.billing_status,
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
      // Some chains call .catch() on the returned promise.
      catch: () => Promise.resolve({ error: null }),
      then: (fn: any) => Promise.resolve({ error: null }).then(fn),
    };
    return b;
  }

  const client = {
    from: (table: string) => builder(table),
  } as any;

  return { client, tables, eventStore, subStore };
}

let stub = makeStub();

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() { return stub.client; },
}));
// Don't spam WhatsApp during tests.
vi.mock("@/lib/billing/notices.server", () => ({
  sendBillingNotice: async () => {},
  pastDueNoticeText: () => "past_due",
  suspensionNoticeText: () => "suspended",
  getPortalUrlForUser: async () => null,
}));
// Provide a single test-store configuration so the webhook handler can find
// a matching webhook secret.
vi.mock("@/lib/payments/provider-config.server", () => ({
  getAllProviderConfigs: async () => [
    {
      id: "cfg-test",
      provider_name: "lemon_squeezy",
      label: "Test",
      store_id: "1",
      api_key: "x",
      webhook_secret: WEBHOOK_SECRET,
      test_mode: true,
      uses_env_fallback: false,
      is_active: true,
    },
  ],
  getActiveProviderConfig: async () => ({
    id: "cfg-test", provider_name: "lemon_squeezy", label: "Test",
    store_id: "1", api_key: "x", webhook_secret: WEBHOOK_SECRET,
    test_mode: true, uses_env_fallback: false, is_active: true,
  }),
  findPlanByVariant: async () => null,
  getProductMapping: async () => null,
  getProviderConfigById: async () => null,
  clearProviderConfigCache: () => {},
}));

// ── Helpers ───────────────────────────────────────────────────────────────

async function hmacHex(body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function postEvent(opts: {
  eventName: string;
  eventId: string;
  body: any;
  tamperSig?: boolean;
}) {
  const bodyStr = JSON.stringify(opts.body);
  const sig = opts.tamperSig ? "deadbeef".repeat(8) : await hmacHex(bodyStr);
  const req = new Request("http://test/api/public/webhooks/lemon-squeezy", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": sig,
      "x-event-name": opts.eventName,
      "x-webhook-id": opts.eventId,
    },
    body: bodyStr,
  });
  // Import route lazily so the vi.mock above is in place.
  const mod: any = await import("@/routes/api/public/webhooks/lemon-squeezy");
  const handler = mod.Route.options.server.handlers.POST;
  return handler({ request: req } as any);
}

function subPayload(opts: { userId: string; subId: string; status: string; updatedAt?: string }) {
  return {
    meta: { custom_data: { user_id: opts.userId } },
    data: {
      id: opts.subId,
      type: "subscriptions",
      attributes: {
        status: opts.status,
        variant_id: "1813392",
        customer_id: "999",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: opts.updatedAt ?? new Date().toISOString(),
        renews_at: "2026-02-01T00:00:00Z",
        ends_at: null,
        cancelled: false,
        urls: {},
      },
    },
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────

beforeEach(() => { stub = makeStub(); });
afterEach(() => { vi.clearAllMocks(); });

describe("Lemon Squeezy webhook simulator", () => {
  it("duplicate delivery only upserts the subscription once", async () => {
    const body = subPayload({ userId: "u1", subId: "sub1", status: "active" });
    const eventId = "dup-event";
    const r1 = await postEvent({ eventName: "subscription_created", eventId, body });
    const r2 = await postEvent({ eventName: "subscription_created", eventId, body });
    const r3 = await postEvent({ eventName: "subscription_created", eventId, body });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    // The second and third calls hit the processed_at short-circuit.
    expect(stub.tables.subscriptions?.upserts.length ?? 0).toBe(1);
  });

  it("out-of-order: older subscription_updated cannot revive an expired sub", async () => {
    const subId = "sub2";
    await postEvent({
      eventName: "subscription_expired",
      eventId: "e1",
      body: subPayload({ userId: "u1", subId, status: "expired", updatedAt: "2026-06-15T12:00:00Z" }),
    });
    await postEvent({
      eventName: "subscription_updated",
      eventId: "e2",
      body: subPayload({ userId: "u1", subId, status: "active", updatedAt: "2026-06-15T11:00:00Z" }),
    });
    const stored = stub.subStore.get(subId);
    expect(stored?.status).toBe("expired");
  });

  it("invalid signature is rejected with 401 and never dispatches", async () => {
    const body = subPayload({ userId: "u1", subId: "sub3", status: "active" });
    const res = await postEvent({ eventName: "subscription_created", eventId: "bad-sig", body, tamperSig: true });
    expect(res.status).toBe(401);
    expect(stub.tables.subscriptions?.upserts ?? []).toEqual([]);
  });

  it("unknown LS status surfaces 5xx so Lemon Squeezy retries", async () => {
    const body = subPayload({ userId: "u1", subId: "sub4", status: "totally-bogus" });
    const res = await postEvent({ eventName: "subscription_updated", eventId: "bogus", body });
    expect(res.status).toBe(500);
    // Event row recorded the error so the admin page can see it.
    const ev = stub.eventStore.get("bogus");
    expect(ev?.processed_at).toBeNull();
  });

  it("past_due → recovered clears billing status", async () => {
    const subId = "sub5";
    const t0 = Date.now() + 10_000; // ensure timestamps are in the future, past wall clock from `now()` writes
    await postEvent({
      eventName: "subscription_created", eventId: "c1",
      body: subPayload({ userId: "u1", subId, status: "active", updatedAt: new Date(t0).toISOString() }),
    });
    const failedPayload = {
      meta: { custom_data: { user_id: "u1" } },
      data: { id: "inv-1", type: "subscription-invoices",
        attributes: { subscription_id: subId, status: "failed", total: 1000, created_at: new Date(t0 + 1000).toISOString(), urls: {} } },
    };
    await postEvent({ eventName: "subscription_payment_failed", eventId: "pf-1", body: failedPayload });
    expect(stub.subStore.get(subId)?.billing_status).toBe("past_due");
    await postEvent({
      eventName: "subscription_updated", eventId: "u-1",
      body: subPayload({ userId: "u1", subId, status: "active", updatedAt: new Date(t0 + 1_000_000).toISOString() }),
    });
    expect(stub.subStore.get(subId)?.billing_status).toBe("active");
  });
});
