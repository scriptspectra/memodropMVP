
REVOKE ALL ON FUNCTION public.merge_user_into(uuid, uuid) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.merge_user_into(uuid, uuid) TO service_role;
