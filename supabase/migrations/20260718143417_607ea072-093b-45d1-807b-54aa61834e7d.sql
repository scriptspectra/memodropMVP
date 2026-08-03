-- Backfill content_hash for legacy YouTube sessions so dedupe matches the
-- canonical youtubeDedupeKey scheme: sha256("youtube:<VIDEO_ID>").
CREATE EXTENSION IF NOT EXISTS pgcrypto;

WITH extracted AS (
  SELECT
    id,
    COALESCE(
      substring(content_url FROM 'youtube\.com/(?:watch\?v=|embed/|v/|shorts/)([A-Za-z0-9_-]{11})'),
      substring(content_url FROM 'youtu\.be/([A-Za-z0-9_-]{11})')
    ) AS video_id
  FROM public.sessions
  WHERE content_type = 'youtube'
    AND content_url IS NOT NULL
)
UPDATE public.sessions s
SET content_hash = encode(digest('youtube:' || e.video_id, 'sha256'), 'hex')
FROM extracted e
WHERE s.id = e.id
  AND e.video_id IS NOT NULL
  AND s.content_hash IS DISTINCT FROM encode(digest('youtube:' || e.video_id, 'sha256'), 'hex');
