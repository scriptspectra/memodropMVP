ALTER TABLE public.payment_provider_config
  ADD COLUMN IF NOT EXISTS store_name text,
  ADD COLUMN IF NOT EXISTS store_url text,
  ADD COLUMN IF NOT EXISTS webhook_endpoint_url text;