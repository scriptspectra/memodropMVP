
-- 1. payment_provider_config
CREATE TABLE public.payment_provider_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_name TEXT NOT NULL DEFAULT 'lemon_squeezy',
  label TEXT NOT NULL,
  lemon_squeezy_store_id TEXT,
  lemon_squeezy_api_key TEXT,
  lemon_squeezy_webhook_secret TEXT,
  test_mode BOOLEAN NOT NULL DEFAULT false,
  uses_env_fallback BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_provider_config TO authenticated;
GRANT ALL ON public.payment_provider_config TO service_role;
ALTER TABLE public.payment_provider_config ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX payment_provider_config_one_active
  ON public.payment_provider_config (provider_name)
  WHERE is_active = true;

CREATE POLICY "Superadmins manage payment provider config"
  ON public.payment_provider_config FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'))
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

CREATE TRIGGER payment_provider_config_updated_at
  BEFORE UPDATE ON public.payment_provider_config
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. payment_products
CREATE TABLE public.payment_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  internal_plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE CASCADE,
  payment_provider_config_id UUID NOT NULL REFERENCES public.payment_provider_config(id) ON DELETE CASCADE,
  lemon_squeezy_product_id TEXT,
  lemon_squeezy_variant_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (internal_plan_id, payment_provider_config_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_products TO authenticated;
GRANT ALL ON public.payment_products TO service_role;
ALTER TABLE public.payment_products ENABLE ROW LEVEL SECURITY;

CREATE INDEX payment_products_variant_lookup
  ON public.payment_products (payment_provider_config_id, lemon_squeezy_variant_id);

CREATE POLICY "Superadmins manage payment products"
  ON public.payment_products FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'))
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

CREATE TRIGGER payment_products_updated_at
  BEFORE UPDATE ON public.payment_products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. payment_config_audit_log
CREATE TABLE public.payment_config_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  previous_config_id UUID REFERENCES public.payment_provider_config(id) ON DELETE SET NULL,
  new_config_id UUID REFERENCES public.payment_provider_config(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.payment_config_audit_log TO authenticated;
GRANT ALL ON public.payment_config_audit_log TO service_role;
ALTER TABLE public.payment_config_audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Superadmins read payment audit log"
  ON public.payment_config_audit_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'));

CREATE POLICY "Superadmins insert payment audit log"
  ON public.payment_config_audit_log FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

-- 4. subscriptions provenance
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS payment_provider_config_id UUID
    REFERENCES public.payment_provider_config(id) ON DELETE SET NULL;

-- 5. Seed initial env-backed config (credentials filled by server fallback)
INSERT INTO public.payment_provider_config
  (provider_name, label, uses_env_fallback, is_active)
VALUES
  ('lemon_squeezy', 'Initial store (environment-backed)', true, true);

-- 6. Seed product mappings for the initial config from existing plans
INSERT INTO public.payment_products
  (internal_plan_id, payment_provider_config_id, lemon_squeezy_product_id, lemon_squeezy_variant_id)
SELECT
  p.id,
  cfg.id,
  p.lemon_squeezy_product_id,
  p.lemon_squeezy_variant_id
FROM public.plans p
CROSS JOIN (
  SELECT id FROM public.payment_provider_config
  WHERE uses_env_fallback = true AND is_active = true
  LIMIT 1
) cfg
WHERE p.lemon_squeezy_variant_id IS NOT NULL;

-- 7. Backfill subscription provenance to the initial config
UPDATE public.subscriptions s
SET payment_provider_config_id = cfg.id
FROM (
  SELECT id FROM public.payment_provider_config
  WHERE uses_env_fallback = true AND is_active = true
  LIMIT 1
) cfg
WHERE s.payment_provider_config_id IS NULL
  AND s.lemon_squeezy_subscription_id IS NOT NULL;
