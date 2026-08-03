
-- Plans: swap lemon_squeezy → paddle
ALTER TABLE public.plans DROP COLUMN IF EXISTS lemon_squeezy_product_id;
ALTER TABLE public.plans DROP COLUMN IF EXISTS lemon_squeezy_variant_id;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS paddle_product_id text;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS paddle_price_id text;

-- Profiles: swap lemon_squeezy → paddle
ALTER TABLE public.profiles DROP COLUMN IF EXISTS lemon_squeezy_customer_id;
ALTER TABLE public.profiles DROP COLUMN IF EXISTS lemon_squeezy_subscription_id;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS paddle_customer_id text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS paddle_subscription_id text;

-- Subscriptions table
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_id uuid REFERENCES public.plans(id),
  paddle_subscription_id text NOT NULL UNIQUE,
  paddle_customer_id text NOT NULL,
  paddle_product_id text,
  paddle_price_id text,
  status text NOT NULL DEFAULT 'active',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'sandbox',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.subscriptions TO authenticated;
GRANT ALL ON public.subscriptions TO service_role;

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view own subscription"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'superadmin'::public.app_role));

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON public.subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_paddle_id ON public.subscriptions(paddle_subscription_id);

CREATE TRIGGER subscriptions_updated
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
