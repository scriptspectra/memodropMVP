
CREATE TABLE public.poll_messages (
  wa_number_id UUID NOT NULL REFERENCES public.whatsapp_numbers(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  sender_jid TEXT NOT NULL,
  to_phone TEXT NOT NULL,
  question TEXT NOT NULL,
  options JSONB NOT NULL,
  message_secret BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (wa_number_id, message_id)
);

GRANT ALL ON public.poll_messages TO service_role;

ALTER TABLE public.poll_messages ENABLE ROW LEVEL SECURITY;

-- No policies → no anon/authenticated access. Service role bypasses RLS.

CREATE INDEX idx_poll_messages_created_at ON public.poll_messages(created_at);

ALTER TABLE public.whatsapp_numbers
  ADD COLUMN IF NOT EXISTS webhook_events_synced_at TIMESTAMPTZ;
