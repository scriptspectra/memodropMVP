ALTER TABLE public.webhook_events
  ADD COLUMN IF NOT EXISTS processed_at timestamptz,
  ADD COLUMN IF NOT EXISTS attempts int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

CREATE INDEX IF NOT EXISTS idx_webhook_events_unprocessed
  ON public.webhook_events (received_at)
  WHERE processed_at IS NULL;

-- Backfill: any existing event row is treated as already processed so we don't
-- accidentally re-fire historical webhooks the next time something touches them.
UPDATE public.webhook_events SET processed_at = received_at WHERE processed_at IS NULL;