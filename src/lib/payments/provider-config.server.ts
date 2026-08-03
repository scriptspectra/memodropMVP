// Payment provider configuration resolver (server-only).
//
// Source of truth: the `payment_provider_config` table. Each row holds the
// credentials for one Lemon Squeezy store. Exactly one row per provider is
// `is_active = true` at a time (enforced by a partial unique index).
//
// A row may have `uses_env_fallback = true`, in which case empty credential
// columns fall back to the legacy env vars. This keeps the live site working
// during the cutover and lets superadmins rotate by editing the row.

export type PaymentProviderConfig = {
  id: string;
  provider_name: string;
  label: string;
  store_id: string;
  api_key: string;
  webhook_secret: string;
  test_mode: boolean;
  uses_env_fallback: boolean;
  is_active: boolean;
};

type Raw = {
  id: string;
  provider_name: string;
  label: string;
  lemon_squeezy_store_id: string | null;
  lemon_squeezy_api_key: string | null;
  lemon_squeezy_webhook_secret: string | null;
  test_mode: boolean;
  uses_env_fallback: boolean;
  is_active: boolean;
};

function withEnvFallback(row: Raw): PaymentProviderConfig {
  const envStore = process.env.LEMONSQUEEZY_STORE_ID ?? "";
  const envKey = process.env.LEMONSQUEEZY_API_KEY ?? "";
  const envSecret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET ?? "";
  return {
    id: row.id,
    provider_name: row.provider_name,
    label: row.label,
    store_id: row.lemon_squeezy_store_id || (row.uses_env_fallback ? envStore : ""),
    api_key: row.lemon_squeezy_api_key || (row.uses_env_fallback ? envKey : ""),
    webhook_secret: row.lemon_squeezy_webhook_secret || (row.uses_env_fallback ? envSecret : ""),
    test_mode: row.test_mode,
    uses_env_fallback: row.uses_env_fallback,
    is_active: row.is_active,
  };
}

let activeCache: { value: PaymentProviderConfig; expiresAt: number } | null = null;
const TTL_MS = 30_000;

async function getAdmin() {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export function clearProviderConfigCache() {
  activeCache = null;
}

export async function getActiveProviderConfig(): Promise<PaymentProviderConfig> {
  if (activeCache && activeCache.expiresAt > Date.now()) return activeCache.value;
  const admin = await getAdmin();
  const { data, error } = await admin
    .from("payment_provider_config")
    .select(
      "id, provider_name, label, lemon_squeezy_store_id, lemon_squeezy_api_key, lemon_squeezy_webhook_secret, test_mode, uses_env_fallback, is_active",
    )
    .eq("provider_name", "lemon_squeezy")
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("No active payment provider configuration found");
  const value = withEnvFallback(data as Raw);
  if (!value.store_id || !value.api_key) {
    throw new Error(
      "Active payment provider configuration is missing credentials. Configure it in Superadmin → Payments.",
    );
  }
  activeCache = { value, expiresAt: Date.now() + TTL_MS };
  return value;
}

export async function getProviderConfigById(id: string): Promise<PaymentProviderConfig | null> {
  const admin = await getAdmin();
  const { data, error } = await admin
    .from("payment_provider_config")
    .select(
      "id, provider_name, label, lemon_squeezy_store_id, lemon_squeezy_api_key, lemon_squeezy_webhook_secret, test_mode, uses_env_fallback, is_active",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? withEnvFallback(data as Raw) : null;
}

export async function getAllProviderConfigs(): Promise<PaymentProviderConfig[]> {
  const admin = await getAdmin();
  const { data, error } = await admin
    .from("payment_provider_config")
    .select(
      "id, provider_name, label, lemon_squeezy_store_id, lemon_squeezy_api_key, lemon_squeezy_webhook_secret, test_mode, uses_env_fallback, is_active",
    )
    .eq("provider_name", "lemon_squeezy");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Raw[]).map(withEnvFallback);
}

/**
 * Resolves the Lemon Squeezy variant ID to use for a plan under a given store.
 * Prefers the `payment_products` mapping; falls back to the legacy
 * `plans.lemon_squeezy_variant_id` column when no mapping exists yet.
 */
export async function getProductMapping(
  planId: string,
  configId: string,
): Promise<{ variantId: string; productId: string | null } | null> {
  const admin = await getAdmin();
  const { data: mapping } = await admin
    .from("payment_products")
    .select("lemon_squeezy_variant_id, lemon_squeezy_product_id")
    .eq("internal_plan_id", planId)
    .eq("payment_provider_config_id", configId)
    .maybeSingle();
  if (mapping && (mapping as any).lemon_squeezy_variant_id) {
    return {
      variantId: String((mapping as any).lemon_squeezy_variant_id),
      productId: (mapping as any).lemon_squeezy_product_id ?? null,
    };
  }
  // Legacy fallback for plans that were configured before the switchable store.
  const { data: plan } = await admin
    .from("plans")
    .select("lemon_squeezy_variant_id, lemon_squeezy_product_id")
    .eq("id", planId)
    .maybeSingle();
  if (plan && (plan as any).lemon_squeezy_variant_id) {
    return {
      variantId: String((plan as any).lemon_squeezy_variant_id),
      productId: (plan as any).lemon_squeezy_product_id ?? null,
    };
  }
  return null;
}

/**
 * Reverse lookup: which internal plan does a Lemon Squeezy variant ID belong
 * to under a specific store? Used by the webhook to identify the plan from
 * the event payload. Falls back to the legacy column when no mapping exists.
 */
export async function findPlanByVariant(
  variantId: string | number,
  configId: string,
): Promise<{ id: string; display_name: string; is_free: boolean } | null> {
  const admin = await getAdmin();
  const v = String(variantId);
  const { data: mapping } = await admin
    .from("payment_products")
    .select("internal_plan_id")
    .eq("payment_provider_config_id", configId)
    .eq("lemon_squeezy_variant_id", v)
    .maybeSingle();
  let planId: string | null = (mapping as any)?.internal_plan_id ?? null;
  if (!planId) {
    const { data: legacy } = await admin
      .from("plans")
      .select("id")
      .eq("lemon_squeezy_variant_id", v)
      .maybeSingle();
    planId = (legacy as any)?.id ?? null;
  }
  if (!planId) return null;
  const { data: plan } = await admin
    .from("plans")
    .select("id, display_name, is_free")
    .eq("id", planId)
    .maybeSingle();
  return (plan as any) ?? null;
}
