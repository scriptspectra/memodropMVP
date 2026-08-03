
-- 1) Flashcards: SELECT only for users; writes via service_role
DROP POLICY IF EXISTS "Users see own flashcards" ON public.flashcards;
CREATE POLICY "Users read own flashcards" ON public.flashcards
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = flashcards.session_id
    AND (s.user_id = auth.uid() OR public.has_role(auth.uid(), 'superadmin'::public.app_role))));

-- 2) Quizzes: SELECT only for users
DROP POLICY IF EXISTS "Users see own quizzes" ON public.quizzes;
CREATE POLICY "Users read own quizzes" ON public.quizzes
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = quizzes.session_id
    AND (s.user_id = auth.uid() OR public.has_role(auth.uid(), 'superadmin'::public.app_role))));

-- 3) Delivery schedule: SELECT only for users
DROP POLICY IF EXISTS "Users see own delivery items" ON public.delivery_schedule;
CREATE POLICY "Users read own delivery items" ON public.delivery_schedule
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = delivery_schedule.session_id
    AND (s.user_id = auth.uid() OR public.has_role(auth.uid(), 'superadmin'::public.app_role))));

-- 4) WhatsApp numbers: revoke column access to secret fields from clients.
--    Keep RLS (superadmin-only) for the non-secret columns, route all
--    secret reads/writes through service_role.
REVOKE ALL ON public.whatsapp_numbers FROM anon, authenticated;
GRANT SELECT
  (id, phone_number, wasender_instance_id, status, current_user_count,
   max_user_capacity, notes, created_at, updated_at, connection_status,
   qr_code, last_synced_at, consecutive_send_failures,
   last_send_failure_at, cooldown_until)
  ON public.whatsapp_numbers TO authenticated;
GRANT ALL ON public.whatsapp_numbers TO service_role;

-- 5) merge_user_into: SECURITY DEFINER admin op, restrict to service_role
REVOKE EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) TO service_role;

-- 6) Contact form: keep public insert, add basic length checks
DROP POLICY IF EXISTS "Anyone can submit contact form" ON public.contact_submissions;
CREATE POLICY "Anyone can submit contact form" ON public.contact_submissions
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    length(btrim(name))    BETWEEN 1 AND 200
    AND length(btrim(email))   BETWEEN 3 AND 320
    AND length(btrim(message)) BETWEEN 1 AND 5000
  );
