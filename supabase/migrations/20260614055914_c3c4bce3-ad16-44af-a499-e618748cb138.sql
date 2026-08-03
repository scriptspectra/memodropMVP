
DROP POLICY IF EXISTS "WA numbers viewable by anyone" ON public.whatsapp_numbers;
REVOKE SELECT ON public.whatsapp_numbers FROM anon;

CREATE POLICY "Superadmin reads WA numbers" ON public.whatsapp_numbers
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'superadmin'));
