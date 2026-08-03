// Helpers that resolve which payment provider config to use for an operation.
// Kept separate from `provider-config.server.ts` to avoid a cycle when callers
// only need the resolver.
import { getActiveProviderConfig, getProviderConfigById, type PaymentProviderConfig } from "./provider-config.server";

async function getAdmin() {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/**
 * Resolves the provider config that originally created a subscription.
 * Falls back to the currently active config when the subscription row is not
 * stamped (legacy rows). This is what keeps the old store's
 * upgrade/cancel/portal calls working after the active store has been
 * switched.
 */
export async function resolveConfigForSubscription(
  lsSubscriptionId: string,
): Promise<PaymentProviderConfig> {
  const admin = await getAdmin();
  const { data } = await admin
    .from("subscriptions")
    .select("payment_provider_config_id")
    .eq("lemon_squeezy_subscription_id", lsSubscriptionId)
    .maybeSingle();
  const configId = (data as any)?.payment_provider_config_id ?? null;
  if (configId) {
    const cfg = await getProviderConfigById(configId);
    if (cfg) return cfg;
  }
  return getActiveProviderConfig();
}

/** Resolve the config for a local subscriptions.id (UUID). */
export async function resolveConfigForSubscriptionRow(
  subscriptionRowId: string,
): Promise<PaymentProviderConfig> {
  const admin = await getAdmin();
  const { data } = await admin
    .from("subscriptions")
    .select("payment_provider_config_id, lemon_squeezy_subscription_id")
    .eq("id", subscriptionRowId)
    .maybeSingle();
  const configId = (data as any)?.payment_provider_config_id ?? null;
  if (configId) {
    const cfg = await getProviderConfigById(configId);
    if (cfg) return cfg;
  }
  return getActiveProviderConfig();
}

/** Resolve the config that created an invoice (via its subscription). */
export async function resolveConfigForInvoice(
  lsInvoiceId: string,
): Promise<PaymentProviderConfig> {
  const admin = await getAdmin();
  const { data: inv } = await admin
    .from("invoices")
    .select("user_id")
    .eq("lemon_squeezy_invoice_id", lsInvoiceId)
    .maybeSingle();
  if ((inv as any)?.user_id) {
    const { data: sub } = await admin
      .from("subscriptions")
      .select("payment_provider_config_id")
      .eq("user_id", (inv as any).user_id)
      .not("payment_provider_config_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const configId = (sub as any)?.payment_provider_config_id ?? null;
    if (configId) {
      const cfg = await getProviderConfigById(configId);
      if (cfg) return cfg;
    }
  }
  return getActiveProviderConfig();
}
