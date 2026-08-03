-- 1. Account status enum + column
CREATE TYPE public.account_status AS ENUM ('active', 'suspended', 'disabled', 'deleted');

ALTER TABLE public.profiles
  ADD COLUMN account_status public.account_status NOT NULL DEFAULT 'active',
  ADD COLUMN past_due_grace_until timestamptz;

-- 2. Server-side gate function used by the auth middleware.
-- SECURITY DEFINER so it can read profiles regardless of RLS, but it only
-- returns a small status DTO for the caller's own user id.
CREATE OR REPLACE FUNCTION public.check_session_access(_user_id uuid)
RETURNS TABLE (
  allowed boolean,
  reason text,
  account_status public.account_status,
  plan_status public.plan_status
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM public.profiles WHERE id = _user_id;

  -- No profile yet (first request after signup trigger race): allow.
  IF NOT FOUND THEN
    RETURN QUERY SELECT true, NULL::text, NULL::public.account_status, NULL::public.plan_status;
    RETURN;
  END IF;

  -- Account-level blocks (suspended / disabled / deleted) win first.
  IF p.account_status IN ('suspended', 'disabled', 'deleted') THEN
    RETURN QUERY SELECT false, ('account_' || p.account_status::text), p.account_status, p.plan_status;
    RETURN;
  END IF;

  -- Subscription enforcement.
  -- cancelled or suspended plan = immediate block.
  IF p.plan_status = 'cancelled' THEN
    RETURN QUERY SELECT false, 'subscription_cancelled', p.account_status, p.plan_status;
    RETURN;
  END IF;

  IF p.plan_status = 'suspended' THEN
    RETURN QUERY SELECT false, 'subscription_suspended', p.account_status, p.plan_status;
    RETURN;
  END IF;

  -- past_due: allow during grace window, otherwise block.
  IF p.plan_status = 'past_due' THEN
    IF p.past_due_grace_until IS NULL OR p.past_due_grace_until > now() THEN
      RETURN QUERY SELECT true, 'past_due_grace', p.account_status, p.plan_status;
      RETURN;
    ELSE
      RETURN QUERY SELECT false, 'subscription_past_due_expired', p.account_status, p.plan_status;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT true, NULL::text, p.account_status, p.plan_status;
END;
$$;

REVOKE ALL ON FUNCTION public.check_session_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_session_access(uuid) TO authenticated, service_role;

-- 3. Trigger: when plan_status flips into past_due, start the 7-day grace
-- window automatically. Cleared when plan returns to active.
CREATE OR REPLACE FUNCTION public.profiles_plan_status_grace()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.plan_status = 'past_due' AND (OLD.plan_status IS DISTINCT FROM 'past_due') THEN
    NEW.past_due_grace_until := now() + interval '7 days';
  ELSIF NEW.plan_status = 'active' AND OLD.plan_status <> 'active' THEN
    NEW.past_due_grace_until := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_plan_status_grace
BEFORE UPDATE OF plan_status ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.profiles_plan_status_grace();
