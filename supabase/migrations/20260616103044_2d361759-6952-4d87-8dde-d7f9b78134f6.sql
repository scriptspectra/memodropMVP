-- Schedule three pg_cron jobs for delivery, session cleanup, and data purge.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Idempotency: drop existing jobs with these names if present.
DO $$
DECLARE
  job RECORD;
BEGIN
  FOR job IN
    SELECT jobname FROM cron.job
    WHERE jobname IN (
      'memodrop-deliver-due-items',
      'memodrop-session-cleanup',
      'memodrop-data-purge'
    )
  LOOP
    PERFORM cron.unschedule(job.jobname);
  END LOOP;
END $$;

-- 1. Deliver due flashcards/quizzes every minute.
SELECT cron.schedule(
  'memodrop-deliver-due-items',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://project--90b8ac0f-ff13-4a35-b90b-307f99b9f23a.lovable.app/api/public/hooks/deliver-due-items',
    headers := '{"Content-Type":"application/json","apikey":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxrZG13d2NhYnd0YXdzaW56dG55Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0MDQ3MDcsImV4cCI6MjA5Njk4MDcwN30.tmC9fXE7HCJIQ3BcpkhF5wBUBgMLVgcPHp8jYnp6d5Q"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);

-- 2. Daily session cleanup at 02:00 UTC: mark completed sessions, send free-plan upgrade nudge.
SELECT cron.schedule(
  'memodrop-session-cleanup',
  '0 2 * * *',
  $$
  SELECT net.http_post(
    url := 'https://project--90b8ac0f-ff13-4a35-b90b-307f99b9f23a.lovable.app/api/public/hooks/session-cleanup',
    headers := '{"Content-Type":"application/json","apikey":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxrZG13d2NhYnd0YXdzaW56dG55Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0MDQ3MDcsImV4cCI6MjA5Njk4MDcwN30.tmC9fXE7HCJIQ3BcpkhF5wBUBgMLVgcPHp8jYnp6d5Q"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);

-- 3. Daily data purge at 03:00 UTC: NULL transcript fields older than retention window.
SELECT cron.schedule(
  'memodrop-data-purge',
  '0 3 * * *',
  $$
  SELECT net.http_post(
    url := 'https://project--90b8ac0f-ff13-4a35-b90b-307f99b9f23a.lovable.app/api/public/hooks/data-purge',
    headers := '{"Content-Type":"application/json","apikey":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxrZG13d2NhYnd0YXdzaW56dG55Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0MDQ3MDcsImV4cCI6MjA5Njk4MDcwN30.tmC9fXE7HCJIQ3BcpkhF5wBUBgMLVgcPHp8jYnp6d5Q"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);