ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS scheduled_plan_id uuid REFERENCES public.plans(id),
  ADD COLUMN IF NOT EXISTS scheduled_change_at timestamptz;