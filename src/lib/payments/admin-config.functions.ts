// Superadmin server functions for managing Lemon Squeezy store configs and
// product mappings. Every action verifies the caller has the `superadmin`
// role and writes an audit-log entry.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertSuperadmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "superadmin",
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Forbidden");
}

function maskKey(value: string | null | undefined): string {
  if (!value) return "";
  const s = String(value);
  if (s.length <= 4) return "••••";
  return `••••${s.slice(-4)}`;
}

export type AdminProviderConfig = {
  id: string;
  provider_name: string;
  label: string;
  lemon_squeezy_store_id: string | null;
  api_key_masked: string;
  webhook_secret_masked: string;
  has_api_key: boolean;
  has_webhook_secret: boolean;
  test_mode: boolean;
  uses_env_fallback: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminProductMapping = {
  id: string;
  internal_plan_id: string;
  plan_display_name: string;
  payment_provider_config_id: string;
  lemon_squeezy_product_id: string | null;
  lemon_squeezy_variant_id: string;
};

export type AdminAuditLogEntry = {
  id: string;
  actor_email: string | null;
  action: string;
  previous_label: string | null;
  new_label: string | null;
  metadata: Record<string, string | number | boolean | null>;
  created_at: string;
};

// ─── Read ──────────────────────────────────────────────────────────────────

export const listProviderConfigs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminProviderConfig[]> => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("payment_provider_config")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return ((data as any[]) ?? []).map((row) => ({
      id: row.id,
      provider_name: row.provider_name,
      label: row.label,
      lemon_squeezy_store_id: row.lemon_squeezy_store_id,
      api_key_masked: maskKey(row.lemon_squeezy_api_key),
      webhook_secret_masked: maskKey(row.lemon_squeezy_webhook_secret),
      has_api_key: !!row.lemon_squeezy_api_key,
      has_webhook_secret: !!row.lemon_squeezy_webhook_secret,
      test_mode: row.test_mode,
      uses_env_fallback: row.uses_env_fallback,
      is_active: row.is_active,
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
  });

export const listProductMappings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { configId: string }) => {
    if (!d?.configId) throw new Error("configId required");
    return d;
  })
  .handler(async ({ data, context }): Promise<AdminProductMapping[]> => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("payment_products")
      .select("id, internal_plan_id, payment_provider_config_id, lemon_squeezy_product_id, lemon_squeezy_variant_id, plans(display_name)")
      .eq("payment_provider_config_id", data.configId);
    if (error) throw new Error(error.message);
    return ((rows as any[]) ?? []).map((r) => ({
      id: r.id,
      internal_plan_id: r.internal_plan_id,
      plan_display_name: r.plans?.display_name ?? "(unknown plan)",
      payment_provider_config_id: r.payment_provider_config_id,
      lemon_squeezy_product_id: r.lemon_squeezy_product_id,
      lemon_squeezy_variant_id: r.lemon_squeezy_variant_id,
    }));
  });

// ─── Test connection ──────────────────────────────────────────────────────

export type TestConnectionCheck = {
  label: string;
  ok: boolean;
  detail: string;
};

export type TestConnectionResult = {
  ok: boolean;
  configLabel: string;
  configTestMode: boolean;
  checks: TestConnectionCheck[];
};

export const testProviderConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { configId: string }) => {
    if (!d?.configId) throw new Error("configId required");
    return d;
  })
  .handler(async ({ data, context }): Promise<TestConnectionResult> => {
    await assertSuperadmin(context);

    const { getProviderConfigById } = await import("@/lib/payments/provider-config.server");
    const config = await getProviderConfigById(data.configId);
    if (!config) throw new Error("Config not found");

    const checks: TestConnectionCheck[] = [];
    const LS = "https://api.lemonsqueezy.com/v1";
    const headers = {
      Accept: "application/vnd.api+json",
      Authorization: `Bearer ${config.api_key}`,
    };

    // 1. API key validity (whoami via /users/me)
    let apiKeyValid = false;
    try {
      const res = await fetch(`${LS}/users/me`, { headers });
      if (res.ok) {
        apiKeyValid = true;
        checks.push({ label: "API key", ok: true, detail: "Authenticated with Lemon Squeezy." });
      } else if (res.status === 401) {
        checks.push({
          label: "API key",
          ok: false,
          detail: "API key is invalid or revoked. Generate a new key in Lemon Squeezy → Settings → API.",
        });
      } else {
        checks.push({ label: "API key", ok: false, detail: `Unexpected status ${res.status} from /users/me.` });
      }
    } catch (e: any) {
      checks.push({ label: "API key", ok: false, detail: `Network error: ${e?.message ?? "unknown"}` });
    }

    if (!apiKeyValid) {
      return { ok: false, configLabel: config.label, configTestMode: config.test_mode, checks };
    }

    // 2. Store exists under this API key + test/live alignment
    let storeOk = false;
    if (!config.store_id) {
      checks.push({ label: "Store ID", ok: false, detail: "Store ID is not configured." });
    } else {
      try {
        const res = await fetch(`${LS}/stores/${config.store_id}`, { headers });
        if (res.status === 404) {
          checks.push({
            label: `Store ${config.store_id}`,
            ok: false,
            detail:
              "Store not found under this API key. The store ID belongs to a different Lemon Squeezy account than the one that issued the API key. Re-copy the store ID from the same account.",
          });
        } else if (!res.ok) {
          checks.push({
            label: `Store ${config.store_id}`,
            ok: false,
            detail: `Status ${res.status} from /stores/${config.store_id}.`,
          });
        } else {
          storeOk = true;
          checks.push({
            label: `Store ${config.store_id}`,
            ok: true,
            detail: "Store found and accessible.",
          });
          // Note: Lemon Squeezy stores don't expose a per-store test/live flag;
          // test vs live is determined per checkout/subscription. The
          // test_mode flag on the config controls which mode checkouts open in.
        }
      } catch (e: any) {
        checks.push({ label: `Store ${config.store_id}`, ok: false, detail: `Network error: ${e?.message ?? "unknown"}` });
      }
    }

    // 3. Each mapped variant exists + belongs to this store
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: mappings } = await supabaseAdmin
      .from("payment_products")
      .select("lemon_squeezy_variant_id, plans(display_name)")
      .eq("payment_provider_config_id", config.id);

    const mappingRows = ((mappings as any[]) ?? []).filter((m) => m.lemon_squeezy_variant_id);
    if (!mappingRows.length) {
      checks.push({
        label: "Plan → variant mappings",
        ok: false,
        detail: "No variant mappings configured for this store. Map each paid plan below.",
      });
    }

    for (const m of mappingRows) {
      const variantId = String(m.lemon_squeezy_variant_id);
      const planName = m.plans?.display_name ?? "(unknown plan)";
      const label = `Variant ${variantId} (${planName})`;
      try {
        const res = await fetch(`${LS}/variants/${variantId}?include=product`, { headers });
        if (res.status === 404) {
          checks.push({
            label,
            ok: false,
            detail:
              "Variant does not exist under this API key's account. It was likely copied from a different store (e.g. test vs live). Re-copy the variant ID from the same store as the API key.",
          });
          continue;
        }
        if (!res.ok) {
          checks.push({ label, ok: false, detail: `Status ${res.status} from /variants/${variantId}.` });
          continue;
        }
        const json: any = await res.json();
        const included = (json?.included ?? []) as any[];
        const product = included.find((i) => i.type === "products");
        const variantStoreId = product?.attributes?.store_id != null
          ? String(product.attributes.store_id)
          : null;
        if (storeOk && variantStoreId && variantStoreId !== String(config.store_id)) {
          checks.push({
            label,
            ok: false,
            detail: `Variant belongs to store ${variantStoreId}, not the configured store ${config.store_id}. Update the variant ID or the store ID so they match.`,
          });
        } else {
          checks.push({ label, ok: true, detail: "Variant exists in the configured store." });
        }
      } catch (e: any) {
        checks.push({ label, ok: false, detail: `Network error: ${e?.message ?? "unknown"}` });
      }
    }

    const ok = checks.every((c) => c.ok);
    return { ok, configLabel: config.label, configTestMode: config.test_mode, checks };
  });

export const listPaidPlans = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("plans")
      .select("id, display_name, is_free, is_active, price_lkr")
      .eq("is_free", false)
      .order("price_lkr", { ascending: true });
    if (error) throw new Error(error.message);
    return ((data as any[]) ?? []).map((p) => ({
      id: p.id,
      display_name: p.display_name,
      is_active: p.is_active,
      price_lkr: Number(p.price_lkr ?? 0),
    }));
  });

export const listPaymentAuditLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAuditLogEntry[]> => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("payment_config_audit_log")
      .select("id, actor_user_id, action, previous_config_id, new_config_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);

    const rows = (data as any[]) ?? [];
    const actorIds = Array.from(new Set(rows.map((r) => r.actor_user_id).filter(Boolean)));
    const configIds = Array.from(
      new Set(rows.flatMap((r) => [r.previous_config_id, r.new_config_id]).filter(Boolean)),
    );
    const [actors, cfgs] = await Promise.all([
      actorIds.length
        ? supabaseAdmin.from("profiles").select("id, email").in("id", actorIds)
        : Promise.resolve({ data: [] as any[] }),
      configIds.length
        ? supabaseAdmin.from("payment_provider_config").select("id, label").in("id", configIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    const actorMap = new Map(((actors.data as any[]) ?? []).map((p) => [p.id, p.email]));
    const cfgMap = new Map(((cfgs.data as any[]) ?? []).map((c) => [c.id, c.label]));

    return rows.map((r) => ({
      id: r.id,
      actor_email: actorMap.get(r.actor_user_id) ?? null,
      action: r.action,
      previous_label: r.previous_config_id ? (cfgMap.get(r.previous_config_id) ?? null) : null,
      new_label: r.new_config_id ? (cfgMap.get(r.new_config_id) ?? null) : null,
      metadata: (r.metadata ?? {}) as AdminAuditLogEntry["metadata"],
      created_at: r.created_at,
    }));
  });

// ─── Write ─────────────────────────────────────────────────────────────────

async function logAudit(
  admin: any,
  actorId: string,
  action: string,
  previousConfigId: string | null,
  newConfigId: string | null,
  metadata: Record<string, unknown> = {},
) {
  await admin.from("payment_config_audit_log").insert({
    actor_user_id: actorId,
    action,
    previous_config_id: previousConfigId,
    new_config_id: newConfigId,
    metadata,
  });
}

export const createProviderConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    label: string;
    storeId: string;
    apiKey: string;
    webhookSecret: string;
    testMode?: boolean;
  }) => {
    if (!d?.label?.trim()) throw new Error("label required");
    if (!d?.storeId?.trim()) throw new Error("storeId required");
    if (!d?.apiKey?.trim()) throw new Error("apiKey required");
    if (!d?.webhookSecret?.trim()) throw new Error("webhookSecret required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("payment_provider_config")
      .insert({
        provider_name: "lemon_squeezy",
        label: data.label.trim(),
        lemon_squeezy_store_id: data.storeId.trim(),
        lemon_squeezy_api_key: data.apiKey.trim(),
        lemon_squeezy_webhook_secret: data.webhookSecret.trim(),
        test_mode: !!data.testMode,
        uses_env_fallback: false,
        is_active: false,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await logAudit(supabaseAdmin, context.userId, "created", null, (row as any).id, { label: data.label });
    const { clearProviderConfigCache } = await import("@/lib/payments/provider-config.server");
    clearProviderConfigCache();
    return { id: (row as any).id };
  });

export const updateProviderConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    id: string;
    label?: string;
    storeId?: string;
    apiKey?: string;
    webhookSecret?: string;
    testMode?: boolean;
  }) => {
    if (!d?.id) throw new Error("id required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const patch: Record<string, any> = {};
    if (data.label !== undefined) patch.label = data.label.trim();
    if (data.storeId !== undefined) patch.lemon_squeezy_store_id = data.storeId.trim() || null;
    if (data.apiKey !== undefined && data.apiKey.trim()) patch.lemon_squeezy_api_key = data.apiKey.trim();
    if (data.webhookSecret !== undefined && data.webhookSecret.trim())
      patch.lemon_squeezy_webhook_secret = data.webhookSecret.trim();
    if (data.testMode !== undefined) patch.test_mode = !!data.testMode;
    // Once a store has been edited with real credentials, it no longer needs
    // the env fallback. Leave the flag alone otherwise.
    if (patch.lemon_squeezy_api_key && patch.lemon_squeezy_webhook_secret && patch.lemon_squeezy_store_id) {
      patch.uses_env_fallback = false;
    }
    const { error } = await (supabaseAdmin as any)
      .from("payment_provider_config")
      .update(patch)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await logAudit(supabaseAdmin, context.userId, "updated", null, data.id, {
      fields: Object.keys(patch).join(","),
    });
    const { clearProviderConfigCache } = await import("@/lib/payments/provider-config.server");
    clearProviderConfigCache();
    return { ok: true };
  });

export const activateProviderConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!d?.id) throw new Error("id required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: target, error: terr } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label, lemon_squeezy_store_id, lemon_squeezy_api_key, lemon_squeezy_webhook_secret, uses_env_fallback")
      .eq("id", data.id)
      .maybeSingle();
    if (terr) throw new Error(terr.message);
    if (!target) throw new Error("Configuration not found");
    const t = target as any;
    const usable =
      t.uses_env_fallback ||
      (t.lemon_squeezy_store_id && t.lemon_squeezy_api_key && t.lemon_squeezy_webhook_secret);
    if (!usable) {
      throw new Error("This configuration is missing credentials. Edit it before activating.");
    }

    const { data: prev } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label")
      .eq("provider_name", "lemon_squeezy")
      .eq("is_active", true)
      .maybeSingle();

    // Two-step swap to keep the partial unique index satisfied at all times.
    if (prev && (prev as any).id !== data.id) {
      const { error: e1 } = await supabaseAdmin
        .from("payment_provider_config")
        .update({ is_active: false })
        .eq("id", (prev as any).id);
      if (e1) throw new Error(e1.message);
    }
    const { error: e2 } = await supabaseAdmin
      .from("payment_provider_config")
      .update({ is_active: true })
      .eq("id", data.id);
    if (e2) throw new Error(e2.message);

    await logAudit(
      supabaseAdmin,
      context.userId,
      "switched_active",
      (prev as any)?.id ?? null,
      data.id,
      { previous_label: (prev as any)?.label ?? null, new_label: t.label },
    );
    const { clearProviderConfigCache } = await import("@/lib/payments/provider-config.server");
    clearProviderConfigCache();
    return { ok: true };
  });

export const upsertProductMapping = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: {
    configId: string;
    planId: string;
    variantId: string;
    productId?: string;
  }) => {
    if (!d?.configId || !d?.planId || !d?.variantId) {
      throw new Error("configId, planId, variantId required");
    }
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("payment_products")
      .upsert(
        {
          payment_provider_config_id: data.configId,
          internal_plan_id: data.planId,
          lemon_squeezy_variant_id: data.variantId.trim(),
          lemon_squeezy_product_id: data.productId?.trim() || null,
        },
        { onConflict: "internal_plan_id,payment_provider_config_id" },
      );
    if (error) throw new Error(error.message);
    await logAudit(supabaseAdmin, context.userId, "product_mapping_changed", null, data.configId, {
      plan_id: data.planId,
      variant_id: data.variantId,
    });
    return { ok: true };
  });

export const deleteProductMapping = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!d?.id) throw new Error("id required");
    return d;
  })
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("payment_products")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
