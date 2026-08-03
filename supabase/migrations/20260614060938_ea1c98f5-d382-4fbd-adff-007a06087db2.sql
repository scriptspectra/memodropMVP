
DROP POLICY IF EXISTS "Plans are viewable by anyone" ON public.plans;
CREATE POLICY "Plans are viewable by anyone"
  ON public.plans FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

CREATE POLICY "No client access to whatsapp_otps"
  ON public.whatsapp_otps FOR ALL
  TO anon, authenticated
  USING (false) WITH CHECK (false);
