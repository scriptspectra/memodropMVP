DO $$
DECLARE target uuid := 'b729e377-970d-4f24-bccd-46d0cbb9496c';
BEGIN
  UPDATE public.admin_alerts SET acknowledged_by = NULL WHERE acknowledged_by = target;
  UPDATE public.config SET updated_by = NULL WHERE updated_by = target;
  UPDATE public.data_purge_log SET triggered_by_user = NULL WHERE triggered_by_user = target;
  DELETE FROM auth.users WHERE id = target;
  INSERT INTO public.admin_alerts (kind, severity, message, context)
  VALUES ('user_deleted', 'info', 'User account deleted: scriptspectra@gmail.com',
    jsonb_build_object('deleted_user_id', target, 'deleted_email', 'scriptspectra@gmail.com', 'by', 'agent_manual'));
END $$;