
-- Plans: add Lemon Squeezy variant ID, drop Paddle columns
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS lemon_squeezy_variant_id text;
ALTER TABLE public.plans ADD COLUMN IF NOT EXISTS lemon_squeezy_product_id text;
ALTER TABLE public.plans DROP COLUMN IF EXISTS paddle_product_id;
ALTER TABLE public.plans DROP COLUMN IF EXISTS paddle_price_id;

-- Subscriptions: rename Paddle columns to Lemon Squeezy equivalents
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_paddle_subscription_id_key;
DROP INDEX IF EXISTS public.idx_subscriptions_paddle_id;

ALTER TABLE public.subscriptions RENAME COLUMN paddle_subscription_id TO lemon_squeezy_subscription_id;
ALTER TABLE public.subscriptions RENAME COLUMN paddle_customer_id    TO lemon_squeezy_customer_id;
ALTER TABLE public.subscriptions DROP COLUMN IF EXISTS paddle_product_id;
ALTER TABLE public.subscriptions DROP COLUMN IF EXISTS paddle_price_id;
ALTER TABLE public.subscriptions ADD  COLUMN IF NOT EXISTS lemon_squeezy_variant_id text;
ALTER TABLE public.subscriptions ADD  COLUMN IF NOT EXISTS lemon_squeezy_order_id text;
ALTER TABLE public.subscriptions ADD  COLUMN IF NOT EXISTS portal_url text;

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_lemon_squeezy_subscription_id_key UNIQUE (lemon_squeezy_subscription_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_ls_sub_id ON public.subscriptions (lemon_squeezy_subscription_id);

-- Profiles: rename Paddle columns
ALTER TABLE public.profiles RENAME COLUMN paddle_customer_id     TO lemon_squeezy_customer_id;
ALTER TABLE public.profiles RENAME COLUMN paddle_subscription_id TO lemon_squeezy_subscription_id;

-- Webhook idempotency log
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  event_id text NOT NULL,
  event_name text NOT NULL,
  payload jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

GRANT SELECT ON public.webhook_events TO authenticated;
GRANT ALL ON public.webhook_events TO service_role;

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Superadmin reads webhook events"
  ON public.webhook_events FOR SELECT
  TO authenticated
  USING (has_role(auth.uid(), 'superadmin'::app_role));
