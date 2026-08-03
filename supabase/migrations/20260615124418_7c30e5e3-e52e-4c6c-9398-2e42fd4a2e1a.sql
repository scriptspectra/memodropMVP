
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS billing_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS payment_failed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_subscriptions_billing_status_failed_at
  ON public.subscriptions (billing_status, payment_failed_at);

CREATE OR REPLACE FUNCTION public.profiles_plan_status_grace()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.plan_status = 'past_due' AND (OLD.plan_status IS DISTINCT FROM 'past_due') THEN
    -- 48-hour grace window (Memodrop dunning policy)
    NEW.past_due_grace_until := now() + interval '48 hours';
  ELSIF NEW.plan_status = 'active' AND OLD.plan_status <> 'active' THEN
    NEW.past_due_grace_until := NULL;
  END IF;
  RETURN NEW;
END;
$function$;
