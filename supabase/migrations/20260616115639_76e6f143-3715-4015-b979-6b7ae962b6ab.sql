
CREATE TABLE public.admin_alerts (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  wa_number_id UUID REFERENCES public.whatsapp_numbers(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES auth.users(id)
);

GRANT SELECT, UPDATE ON public.admin_alerts TO authenticated;
GRANT ALL ON public.admin_alerts TO service_role;

ALTER TABLE public.admin_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Superadmins can view admin alerts"
  ON public.admin_alerts FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'));

CREATE POLICY "Superadmins can acknowledge admin alerts"
  ON public.admin_alerts FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'))
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

CREATE INDEX admin_alerts_unack_idx
  ON public.admin_alerts (created_at DESC)
  WHERE acknowledged_at IS NULL;

ALTER TABLE public.whatsapp_numbers
  ADD COLUMN IF NOT EXISTS consecutive_send_failures INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_send_failure_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ;
