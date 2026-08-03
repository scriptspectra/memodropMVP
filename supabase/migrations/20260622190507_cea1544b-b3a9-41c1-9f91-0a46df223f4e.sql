
CREATE POLICY "Users read own session PDFs"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'session-pdfs'
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR public.has_role(auth.uid(), 'superadmin')
  )
);
