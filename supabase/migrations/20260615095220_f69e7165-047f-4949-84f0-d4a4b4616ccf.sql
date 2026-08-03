DROP POLICY IF EXISTS "Config readable by auth" ON public.config;

CREATE POLICY "Superadmin reads config"
ON public.config
FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'superadmin'::public.app_role));
