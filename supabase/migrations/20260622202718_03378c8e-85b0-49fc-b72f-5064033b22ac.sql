ALTER TABLE public.delivery_schedule
  ADD COLUMN IF NOT EXISTS wasender_message_id text,
  ADD COLUMN IF NOT EXISTS ack_status text,
  ADD COLUMN IF NOT EXISTS ack_deadline timestamptz;

CREATE INDEX IF NOT EXISTS idx_delivery_pending_ack
  ON public.delivery_schedule (ack_deadline)
  WHERE status = 'sent' AND ack_status = 'pending_ack';

CREATE INDEX IF NOT EXISTS idx_delivery_wasender_message_id
  ON public.delivery_schedule (wasender_message_id)
  WHERE wasender_message_id IS NOT NULL;