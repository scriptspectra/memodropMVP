ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS recall_name text,
  ADD COLUMN IF NOT EXISTS recall_name_normalized text;

CREATE INDEX IF NOT EXISTS sessions_user_recall_norm_idx
  ON public.sessions (user_id, recall_name_normalized)
  WHERE recall_name_normalized IS NOT NULL;

INSERT INTO public.config (key, value)
VALUES ('session_retention_days', to_jsonb(60))
ON CONFLICT (key) DO NOTHING;