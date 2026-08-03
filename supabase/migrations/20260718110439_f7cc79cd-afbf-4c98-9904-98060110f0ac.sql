
INSERT INTO public.config (key, value) VALUES ('session_retention_days', to_jsonb(30))
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.data_purge_log ADD COLUMN IF NOT EXISTS metadata jsonb;

CREATE INDEX IF NOT EXISTS sessions_user_hash_status_idx
  ON public.sessions (user_id, content_hash, status);
