// Server functions powering the "Activate Live Mode" wizard in the
// Superadmin Payments page. Performs Lemon Squeezy API validation, atomic
// creation of a new live store config + product mappings, and one-click
// rollback to the previously active store (typically Test Mode).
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

const LS = "https://api.lemonsqueezy.com/v1";

async function lsGet(apiKey: string, path: string): Promise<{ ok: boolean; status: number; json: any }> {
  try {
    const res = await fetch(`${LS}${path}`, {
      headers: {
        Accept: "application/vnd.api+json",
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  } catch (e) {
    return { ok: false, status: 0, json: { error: (e as Error).message } };
  }
}

export type WizardPlanMapping = {
  planId: string;
  planName: string;
  productId: string;
  variantId: string;
};

export type WizardPayload = {
  storeId: string;
  storeName: string;
  storeUrl: string;
  apiKey: string;
  webhookSecret: string;
  webhookEndpointUrl: string;
  mappings: WizardPlanMapping[];
};

export type CheckResult = { id: string; label: string; ok: boolean; detail: string };

function validatePayload(p: WizardPayload): string | null {
  if (!p) return "Missing payload";
  if (!p.storeId?.trim()) return "Live Store ID is required";
  if (!p.storeName?.trim()) return "Store Name is required";
  if (!p.storeUrl?.trim()) return "Store URL is required";
  if (!p.apiKey?.trim()) return "Live API Key is required";
  if (!p.webhookSecret?.trim()) return "Live Webhook Secret is required";
  if (!p.webhookEndpointUrl?.trim()) return "Live Webhook Endpoint URL is required";
  if (!Array.isArray(p.mappings) || p.mappings.length === 0) return "At least one plan mapping is required";
  for (const m of p.mappings) {
    if (!m.productId?.trim() || !m.variantId?.trim()) {
      return `Plan "${m.planName}" is missing Product ID or Variant ID`;
    }
  }
  return null;
}

export const runLiveModeChecks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: WizardPayload) => d)
  .handler(async ({ data, context }): Promise<{ checks: CheckResult[]; allPassed: boolean }> => {
    await assertSuperadmin(context);
    const checks: CheckResult[] = [];

    const guard = validatePayload(data);
    if (guard) {
      return {
        allPassed: false,
        checks: [{ id: "payload", label: "Required fields", ok: false, detail: guard }],
      };
    }

    // Check 1: API key works
    const ping = await lsGet(data.apiKey.trim(), "/users/me");
    checks.push({
      id: "api_key",
      label: "API key can communicate with Lemon Squeezy",
      ok: ping.ok,
      detail: ping.ok
        ? `Authenticated as ${ping.json?.data?.attributes?.email ?? "user"}`
        : ping.json?.errors?.[0]?.detail ?? `HTTP ${ping.status}`,
    });

    // Check 2: Store ID belongs to this account
    const storeRes = await lsGet(data.apiKey.trim(), `/stores/${encodeURIComponent(data.storeId.trim())}`);
    checks.push({
      id: "store_id",
      label: "Store ID matches the authenticated account",
      ok: storeRes.ok,
      detail: storeRes.ok
        ? `Store: ${storeRes.json?.data?.attributes?.name ?? data.storeName}`
        : storeRes.json?.errors?.[0]?.detail ?? `HTTP ${storeRes.status}`,
    });

    // Check 3 + 4: each product + variant exists
    const productResults: CheckResult[] = [];
    const variantResults: CheckResult[] = [];
    for (const m of data.mappings) {
      const [pr, vr] = await Promise.all([
        lsGet(data.apiKey.trim(), `/products/${encodeURIComponent(m.productId.trim())}`),
        lsGet(data.apiKey.trim(), `/variants/${encodeURIComponent(m.variantId.trim())}`),
      ]);
      productResults.push({
        id: `product_${m.planId}`,
        label: `Product exists for "${m.planName}"`,
        ok: pr.ok,
        detail: pr.ok
          ? pr.json?.data?.attributes?.name ?? m.productId
          : pr.json?.errors?.[0]?.detail ?? `HTTP ${pr.status}`,
      });
      // also verify variant belongs to product
      const variantStoreId = vr.json?.data?.attributes?.product_id;
      const matchesProduct = vr.ok && (!m.productId || String(variantStoreId) === String(m.productId).trim());
      variantResults.push({
        id: `variant_${m.planId}`,
        label: `Variant exists for "${m.planName}"`,
        ok: vr.ok && matchesProduct,
        detail: !vr.ok
          ? vr.json?.errors?.[0]?.detail ?? `HTTP ${vr.status}`
          : !matchesProduct
            ? `Variant ${m.variantId} does not belong to product ${m.productId}`
            : vr.json?.data?.attributes?.name ?? m.variantId,
      });
    }
    checks.push(...productResults, ...variantResults);

    // Check 5: webhook secret provided (length sanity)
    checks.push({
      id: "webhook_secret",
      label: "Webhook signing secret provided",
      ok: data.webhookSecret.trim().length >= 8,
      detail:
        data.webhookSecret.trim().length >= 8
          ? "Secret captured (min 8 chars)"
          : "Webhook secret must be at least 8 characters",
    });

    // Check 6: every active paid plan has a mapping
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: plans } = await supabaseAdmin
      .from("plans")
      .select("id, display_name, is_active, is_free")
      .eq("is_free", false)
      .eq("is_active", true);
    const mappedPlanIds = new Set(data.mappings.map((m) => m.planId));
    const missing = ((plans as any[]) ?? []).filter((p) => !mappedPlanIds.has(p.id));
    checks.push({
      id: "plan_coverage",
      label: "All active paid plans have a mapping",
      ok: missing.length === 0,
      detail:
        missing.length === 0
          ? `${data.mappings.length} plan(s) mapped`
          : `Missing: ${missing.map((p) => p.display_name).join(", ")}`,
    });

    const allPassed = checks.every((c) => c.ok);
    return { checks, allPassed };
  });

export const activateLiveMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: WizardPayload) => d)
  .handler(async ({ data, context }) => {
    await assertSuperadmin(context);
    const guard = validatePayload(data);
    if (guard) throw new Error(guard);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Re-run validation server-side to prevent activating a config that
    // never passed the checklist.
    const { checks, allPassed } = await (runLiveModeChecks as any)({ data });
    if (!allPassed) {
      const failed = checks.filter((c: CheckResult) => !c.ok).map((c: CheckResult) => c.label).join("; ");
      throw new Error(`Validation failed: ${failed}`);
    }

    // Snapshot the currently active config (for audit + rollback).
    const { data: prev } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label, test_mode")
      .eq("provider_name", "lemon_squeezy")
      .eq("is_active", true)
      .maybeSingle();

    const label = `Live — ${data.storeName.trim()}`;

    // Create the new live config (test_mode = false, is_active = false initially).
    const { data: created, error: cerr } = await supabaseAdmin
      .from("payment_provider_config")
      .insert({
        provider_name: "lemon_squeezy",
        label,
        store_name: data.storeName.trim(),
        store_url: data.storeUrl.trim(),
        lemon_squeezy_store_id: data.storeId.trim(),
        lemon_squeezy_api_key: data.apiKey.trim(),
        lemon_squeezy_webhook_secret: data.webhookSecret.trim(),
        webhook_endpoint_url: data.webhookEndpointUrl.trim(),
        test_mode: false,
        uses_env_fallback: false,
        is_active: false,
      })
      .select("id")
      .single();
    if (cerr) throw new Error(cerr.message);
    const newId = (created as any).id as string;

    // Save product mappings.
    for (const m of data.mappings) {
      const { error: merr } = await supabaseAdmin
        .from("payment_products")
        .upsert(
          {
            payment_provider_config_id: newId,
            internal_plan_id: m.planId,
            lemon_squeezy_product_id: m.productId.trim(),
            lemon_squeezy_variant_id: m.variantId.trim(),
          },
          { onConflict: "internal_plan_id,payment_provider_config_id" },
        );
      if (merr) throw new Error(merr.message);
    }

    // Atomic-ish swap to keep the partial unique index satisfied.
    if (prev && (prev as any).id !== newId) {
      const { error: e1 } = await supabaseAdmin
        .from("payment_provider_config")
        .update({ is_active: false })
        .eq("id", (prev as any).id);
      if (e1) throw new Error(e1.message);
    }
    const { error: e2 } = await supabaseAdmin
      .from("payment_provider_config")
      .update({ is_active: true })
      .eq("id", newId);
    if (e2) throw new Error(e2.message);

    await supabaseAdmin.from("payment_config_audit_log").insert({
      actor_user_id: context.userId,
      action: "activated_live_mode",
      previous_config_id: (prev as any)?.id ?? null,
      new_config_id: newId,
      metadata: {
        previous_label: (prev as any)?.label ?? null,
        previous_mode: (prev as any)?.test_mode === false ? "live" : "test",
        new_label: label,
        new_mode: "live",
        store_id: data.storeId.trim(),
        store_name: data.storeName.trim(),
        store_url: data.storeUrl.trim(),
        webhook_endpoint_url: data.webhookEndpointUrl.trim(),
      },
    });

    const { clearProviderConfigCache } = await import("@/lib/payments/provider-config.server");
    clearProviderConfigCache();
    return { ok: true, newConfigId: newId, previousConfigId: (prev as any)?.id ?? null };
  });

export const rollbackToTestMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Find the most recent live-mode activation to learn what was active before.
    const { data: lastActivation } = await supabaseAdmin
      .from("payment_config_audit_log")
      .select("id, previous_config_id, new_config_id, metadata")
      .eq("action", "activated_live_mode")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const rollbackTargetId = (lastActivation as any)?.previous_config_id as string | null;
    if (!rollbackTargetId) {
      throw new Error("No previous configuration to roll back to.");
    }

    const { data: target, error: terr } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label, test_mode")
      .eq("id", rollbackTargetId)
      .maybeSingle();
    if (terr) throw new Error(terr.message);
    if (!target) throw new Error("Previous configuration no longer exists.");

    const { data: currentActive } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label, test_mode")
      .eq("provider_name", "lemon_squeezy")
      .eq("is_active", true)
      .maybeSingle();

    if (currentActive && (currentActive as any).id !== rollbackTargetId) {
      const { error: e1 } = await supabaseAdmin
        .from("payment_provider_config")
        .update({ is_active: false })
        .eq("id", (currentActive as any).id);
      if (e1) throw new Error(e1.message);
    }
    const { error: e2 } = await supabaseAdmin
      .from("payment_provider_config")
      .update({ is_active: true })
      .eq("id", rollbackTargetId);
    if (e2) throw new Error(e2.message);

    await supabaseAdmin.from("payment_config_audit_log").insert({
      actor_user_id: context.userId,
      action: "rolled_back_to_test_mode",
      previous_config_id: (currentActive as any)?.id ?? null,
      new_config_id: rollbackTargetId,
      metadata: {
        previous_label: (currentActive as any)?.label ?? null,
        previous_mode: (currentActive as any)?.test_mode === false ? "live" : "test",
        new_label: (target as any).label,
        new_mode: (target as any).test_mode === false ? "live" : "test",
      },
    });

    const { clearProviderConfigCache } = await import("@/lib/payments/provider-config.server");
    clearProviderConfigCache();
    return { ok: true };
  });

export const getRollbackTarget = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperadmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lastActivation } = await supabaseAdmin
      .from("payment_config_audit_log")
      .select("previous_config_id, metadata, created_at")
      .eq("action", "activated_live_mode")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const prevId = (lastActivation as any)?.previous_config_id ?? null;
    if (!prevId) return { available: false as const };
    const { data: target } = await supabaseAdmin
      .from("payment_provider_config")
      .select("id, label, test_mode, is_active")
      .eq("id", prevId)
      .maybeSingle();
    if (!target) return { available: false as const };
    return {
      available: true as const,
      target: {
        id: (target as any).id,
        label: (target as any).label as string,
        test_mode: (target as any).test_mode as boolean,
        is_active: (target as any).is_active as boolean,
      },
      activatedAt: (lastActivation as any)?.created_at as string,
    };
  });
