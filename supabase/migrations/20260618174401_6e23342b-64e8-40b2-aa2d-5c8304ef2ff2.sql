CREATE OR REPLACE FUNCTION public.merge_user_into(_from uuid, _into uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  src public.profiles%ROWTYPE;
  dst public.profiles%ROWTYPE;
BEGIN
  IF _from IS NULL OR _into IS NULL THEN
    RAISE EXCEPTION 'merge_user_into: both ids required';
  END IF;
  IF _from = _into THEN
    RAISE EXCEPTION 'merge_user_into: source equals destination';
  END IF;

  SELECT * INTO dst FROM public.profiles WHERE id = _into;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'merge_user_into: destination profile does not exist';
  END IF;
  SELECT * INTO src FROM public.profiles WHERE id = _from;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Free unique fields on the source profile before assigning them to the destination.
  -- This avoids profiles_whatsapp_number_key conflicts when a WhatsApp-only account
  -- is merged into an email account during number verification.
  UPDATE public.profiles
     SET whatsapp_number = NULL,
         whatsapp_verified = false,
         google_id = NULL,
         assigned_wa_number_id = NULL
   WHERE id = _from;

  -- Re-point user-owned data. flashcards/quizzes/delivery_schedule are owned
  -- transitively via sessions, so updating sessions.user_id is enough for them.
  UPDATE public.sessions           SET user_id = _into WHERE user_id = _from;
  UPDATE public.invoices           SET user_id = _into WHERE user_id = _from;
  UPDATE public.subscriptions      SET user_id = _into WHERE user_id = _from;
  UPDATE public.messages_log       SET user_id = _into WHERE user_id = _from;
  UPDATE public.bot_conversations  SET user_id = _into WHERE user_id = _from;
  UPDATE public.whatsapp_otps      SET user_id = _into WHERE user_id = _from;

  -- Preserve any roles from the source without violating the unique user-role pair.
  INSERT INTO public.user_roles (user_id, role)
  SELECT _into, role
    FROM public.user_roles
   WHERE user_id = _from
  ON CONFLICT (user_id, role) DO NOTHING;
  DELETE FROM public.user_roles WHERE user_id = _from;

  UPDATE public.profiles
     SET whatsapp_number       = COALESCE(dst.whatsapp_number,       src.whatsapp_number),
         whatsapp_verified     = (dst.whatsapp_verified OR src.whatsapp_verified),
         google_id             = COALESCE(dst.google_id,             src.google_id),
         assigned_wa_number_id = COALESCE(dst.assigned_wa_number_id, src.assigned_wa_number_id),
         conversation_state    = CASE WHEN dst.whatsapp_number IS NULL AND src.whatsapp_number IS NOT NULL
                                      THEN src.conversation_state ELSE dst.conversation_state END
   WHERE id = _into;

  DELETE FROM auth.users WHERE id = _from;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) TO service_role;