
-- 1. Unique google_id constraint (partial — only when set)
CREATE UNIQUE INDEX IF NOT EXISTS profiles_google_id_unique
  ON public.profiles (google_id)
  WHERE google_id IS NOT NULL;

-- 2. Backfill google_id from auth.identities for existing Google sign-ins
UPDATE public.profiles p
   SET google_id = i.provider_id
  FROM auth.identities i
 WHERE i.user_id = p.id
   AND i.provider = 'google'
   AND p.google_id IS NULL;

-- 3. SECURITY DEFINER merge function
CREATE OR REPLACE FUNCTION public.merge_user_into(_from uuid, _into uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    -- nothing to merge
    RETURN;
  END IF;

  -- Re-point all user-owned data
  UPDATE public.sessions           SET user_id = _into WHERE user_id = _from;
  UPDATE public.flashcards         SET user_id = _into WHERE user_id = _from;
  UPDATE public.quizzes            SET user_id = _into WHERE user_id = _from;
  UPDATE public.invoices           SET user_id = _into WHERE user_id = _from;
  UPDATE public.delivery_schedule  SET user_id = _into WHERE user_id = _from;
  UPDATE public.messages_log       SET user_id = _into WHERE user_id = _from;
  UPDATE public.bot_conversations  SET user_id = _into WHERE user_id = _from;
  UPDATE public.whatsapp_otps      SET user_id = _into WHERE user_id = _from;

  -- Carry over identity fields when destination is empty
  UPDATE public.profiles
     SET whatsapp_number       = COALESCE(dst.whatsapp_number,       src.whatsapp_number),
         whatsapp_verified     = (dst.whatsapp_verified OR src.whatsapp_verified),
         google_id             = COALESCE(dst.google_id,             src.google_id),
         assigned_wa_number_id = COALESCE(dst.assigned_wa_number_id, src.assigned_wa_number_id),
         conversation_state    = CASE WHEN dst.whatsapp_number IS NULL AND src.whatsapp_number IS NOT NULL
                                      THEN src.conversation_state ELSE dst.conversation_state END
   WHERE id = _into;

  -- Clear the source's whatsapp_number to avoid unique-conflict on delete cascade timing
  UPDATE public.profiles
     SET whatsapp_number = NULL,
         google_id = NULL,
         assigned_wa_number_id = NULL
   WHERE id = _from;

  -- Delete source auth user (cascades the profiles row + user_roles)
  DELETE FROM auth.users WHERE id = _from;
END;
$$;

REVOKE ALL ON FUNCTION public.merge_user_into(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) TO service_role;
