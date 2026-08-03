
ALTER TABLE public.whatsapp_numbers
  ADD COLUMN IF NOT EXISTS wasender_session_api_key TEXT;
