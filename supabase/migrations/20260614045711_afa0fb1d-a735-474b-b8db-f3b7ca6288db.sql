
-- =========================================================
-- ENUMS
-- =========================================================
CREATE TYPE public.app_role AS ENUM ('user', 'superadmin');
CREATE TYPE public.plan_status AS ENUM ('active', 'past_due', 'cancelled', 'suspended');
CREATE TYPE public.wa_number_status AS ENUM ('active', 'restricted', 'suspended');
CREATE TYPE public.session_status AS ENUM ('processing', 'active', 'paused', 'completed', 'failed');
CREATE TYPE public.session_content_type AS ENUM ('youtube', 'pdf');
CREATE TYPE public.conversation_state AS ENUM ('new','awaiting_content','awaiting_flashcard_count','awaiting_time_gap','processing','session_active','general');
CREATE TYPE public.delivery_item_type AS ENUM ('flashcard','quiz');
CREATE TYPE public.delivery_status AS ENUM ('pending','sent','failed');
CREATE TYPE public.message_direction AS ENUM ('inbound','outbound');
CREATE TYPE public.message_type AS ENUM ('text','poll','document','image','template');

-- =========================================================
-- updated_at helper
-- =========================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- =========================================================
-- PLANS
-- =========================================================
CREATE TABLE public.plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  price_lkr NUMERIC(10,2) NOT NULL DEFAULT 0,
  display_price_label TEXT,
  lemon_squeezy_product_id TEXT,
  lemon_squeezy_variant_id TEXT,
  max_uploads_per_month INTEGER NOT NULL DEFAULT 1,
  max_flashcards_per_session INTEGER NOT NULL DEFAULT 10,
  flashcard_poll_options JSONB NOT NULL DEFAULT '[5,7,10]'::jsonb,
  time_gap_poll_options JSONB NOT NULL DEFAULT '["15 min","30 min","1 hour","2 hours","Once daily"]'::jsonb,
  time_gap_randomisation_factor NUMERIC(4,3) NOT NULL DEFAULT 0.2,
  max_words_to_ai INTEGER NOT NULL DEFAULT 2000,
  display_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  highlight_plan BOOLEAN NOT NULL DEFAULT false,
  cta_text TEXT NOT NULL DEFAULT 'Get Started',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_free BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.plans TO anon, authenticated;
GRANT ALL ON public.plans TO service_role;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Plans are viewable by anyone" ON public.plans FOR SELECT USING (is_active = true OR true);
CREATE TRIGGER plans_updated BEFORE UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- WHATSAPP NUMBERS
-- =========================================================
CREATE TABLE public.whatsapp_numbers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number TEXT NOT NULL UNIQUE,
  wasender_instance_id TEXT,
  status public.wa_number_status NOT NULL DEFAULT 'active',
  current_user_count INTEGER NOT NULL DEFAULT 0,
  max_user_capacity INTEGER NOT NULL DEFAULT 500,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.whatsapp_numbers TO anon, authenticated;
GRANT ALL ON public.whatsapp_numbers TO service_role;
ALTER TABLE public.whatsapp_numbers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "WA numbers viewable by anyone" ON public.whatsapp_numbers FOR SELECT USING (true);
CREATE TRIGGER wa_numbers_updated BEFORE UPDATE ON public.whatsapp_numbers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- PROFILES
-- =========================================================
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  email TEXT,
  whatsapp_number TEXT UNIQUE,
  whatsapp_verified BOOLEAN NOT NULL DEFAULT false,
  google_id TEXT,
  plan_id UUID REFERENCES public.plans(id),
  plan_status public.plan_status NOT NULL DEFAULT 'active',
  lemon_squeezy_customer_id TEXT,
  lemon_squeezy_subscription_id TEXT,
  assigned_wa_number_id UUID REFERENCES public.whatsapp_numbers(id),
  conversation_state public.conversation_state NOT NULL DEFAULT 'new',
  preferred_delivery_time TIME,
  theme_preference TEXT NOT NULL DEFAULT 'light',
  last_active_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER profiles_updated BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- USER ROLES (separate, secured by definer fn)
-- =========================================================
CREATE TABLE public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

CREATE POLICY "Users see own roles" ON public.user_roles FOR SELECT TO authenticated USING (auth.uid() = user_id OR public.has_role(auth.uid(),'superadmin'));

-- Profile policies (now that has_role exists)
CREATE POLICY "Users view own profile" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id OR public.has_role(auth.uid(),'superadmin'));
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id OR public.has_role(auth.uid(),'superadmin'));
CREATE POLICY "Users insert own profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

-- =========================================================
-- AUTO-CREATE PROFILE TRIGGER
-- =========================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE free_plan_id UUID;
BEGIN
  SELECT id INTO free_plan_id FROM public.plans WHERE is_free = true LIMIT 1;
  INSERT INTO public.profiles (id, name, email, plan_id)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'name', NEW.raw_user_meta_data->>'full_name', split_part(NEW.email,'@',1)),
    NEW.email,
    free_plan_id
  );
  INSERT INTO public.user_roles (user_id, role) VALUES (NEW.id, 'user') ON CONFLICT DO NOTHING;
  RETURN NEW;
END; $$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =========================================================
-- SESSIONS
-- =========================================================
CREATE TABLE public.sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content_type public.session_content_type NOT NULL,
  content_url TEXT,
  content_filename TEXT,
  content_title TEXT,
  content_hash TEXT,
  transcript_full TEXT,
  transcript_truncated TEXT,
  markdown_purged_at TIMESTAMPTZ,
  word_count_full INTEGER,
  word_count_sent_to_ai INTEGER,
  plan_at_creation UUID REFERENCES public.plans(id),
  flashcard_count_requested INTEGER,
  time_gap_selected_minutes INTEGER,
  time_gap_randomisation_factor NUMERIC(4,3),
  status public.session_status NOT NULL DEFAULT 'processing',
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions TO authenticated;
GRANT ALL ON public.sessions TO service_role;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users manage own sessions" ON public.sessions FOR ALL TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'superadmin'))
  WITH CHECK (auth.uid() = user_id OR public.has_role(auth.uid(),'superadmin'));
CREATE INDEX idx_sessions_user ON public.sessions(user_id);
CREATE INDEX idx_sessions_status ON public.sessions(status);
CREATE TRIGGER sessions_updated BEFORE UPDATE ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- =========================================================
-- FLASHCARDS
-- =========================================================
CREATE TABLE public.flashcards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  index INTEGER NOT NULL,
  title TEXT,
  content TEXT NOT NULL,
  key_terms JSONB DEFAULT '[]'::jsonb,
  delivered BOOLEAN NOT NULL DEFAULT false,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.flashcards TO authenticated;
GRANT ALL ON public.flashcards TO service_role;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own flashcards" ON public.flashcards FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))));
CREATE INDEX idx_flashcards_session ON public.flashcards(session_id);

-- =========================================================
-- QUIZZES
-- =========================================================
CREATE TABLE public.quizzes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  index INTEGER NOT NULL,
  related_flashcard_index INTEGER,
  question TEXT NOT NULL,
  options JSONB NOT NULL,
  correct_index INTEGER NOT NULL,
  explanation TEXT,
  delivered BOOLEAN NOT NULL DEFAULT false,
  delivered_at TIMESTAMPTZ,
  user_answer_index INTEGER,
  answered_correctly BOOLEAN,
  answered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quizzes TO authenticated;
GRANT ALL ON public.quizzes TO service_role;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own quizzes" ON public.quizzes FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))));
CREATE INDEX idx_quizzes_session ON public.quizzes(session_id);

-- =========================================================
-- DELIVERY SCHEDULE
-- =========================================================
CREATE TABLE public.delivery_schedule (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  item_type public.delivery_item_type NOT NULL,
  item_id UUID NOT NULL,
  base_scheduled_at TIMESTAMPTZ NOT NULL,
  actual_scheduled_at TIMESTAMPTZ NOT NULL,
  delivered_at TIMESTAMPTZ,
  status public.delivery_status NOT NULL DEFAULT 'pending',
  retry_count INTEGER NOT NULL DEFAULT 0,
  wa_number_id UUID REFERENCES public.whatsapp_numbers(id),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.delivery_schedule TO authenticated;
GRANT ALL ON public.delivery_schedule TO service_role;
ALTER TABLE public.delivery_schedule ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own delivery items" ON public.delivery_schedule FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_id AND (s.user_id = auth.uid() OR public.has_role(auth.uid(),'superadmin'))));
CREATE INDEX idx_delivery_due ON public.delivery_schedule(actual_scheduled_at, status);

-- =========================================================
-- MESSAGES LOG
-- =========================================================
CREATE TABLE public.messages_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  direction public.message_direction NOT NULL,
  wa_number_id UUID REFERENCES public.whatsapp_numbers(id),
  recipient_number TEXT,
  message_type public.message_type NOT NULL DEFAULT 'text',
  content_preview TEXT,
  payload JSONB,
  wasender_message_id TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.messages_log TO authenticated;
GRANT ALL ON public.messages_log TO service_role;
ALTER TABLE public.messages_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own messages" ON public.messages_log FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'superadmin'));
CREATE INDEX idx_messages_user ON public.messages_log(user_id, sent_at DESC);

-- =========================================================
-- INVOICES
-- =========================================================
CREATE TABLE public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lemon_squeezy_invoice_id TEXT UNIQUE,
  amount_lkr NUMERIC(10,2) NOT NULL,
  plan_name TEXT,
  billing_date TIMESTAMPTZ,
  invoice_url TEXT,
  status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.invoices TO authenticated;
GRANT ALL ON public.invoices TO service_role;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own invoices" ON public.invoices FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(),'superadmin'));

-- =========================================================
-- CONFIG (key/value)
-- =========================================================
CREATE TABLE public.config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES auth.users(id)
);
GRANT SELECT ON public.config TO authenticated;
GRANT ALL ON public.config TO service_role;
ALTER TABLE public.config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Config readable by auth" ON public.config FOR SELECT TO authenticated USING (true);
CREATE POLICY "Superadmin manages config" ON public.config FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'superadmin')) WITH CHECK (public.has_role(auth.uid(),'superadmin'));

-- =========================================================
-- FAQS
-- =========================================================
CREATE TABLE public.faqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_pattern TEXT NOT NULL,
  answer TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.faqs TO anon, authenticated;
GRANT ALL ON public.faqs TO service_role;
ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "FAQs viewable by anyone" ON public.faqs FOR SELECT USING (is_active = true OR public.has_role(auth.uid(),'superadmin'));
CREATE POLICY "Superadmin manages faqs" ON public.faqs FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'superadmin')) WITH CHECK (public.has_role(auth.uid(),'superadmin'));
CREATE TRIGGER faqs_updated BEFORE UPDATE ON public.faqs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Plans/WA admin policies
CREATE POLICY "Superadmin manages plans" ON public.plans FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'superadmin')) WITH CHECK (public.has_role(auth.uid(),'superadmin'));
CREATE POLICY "Superadmin manages WA numbers" ON public.whatsapp_numbers FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'superadmin')) WITH CHECK (public.has_role(auth.uid(),'superadmin'));
CREATE POLICY "Superadmin manages user_roles" ON public.user_roles FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'superadmin')) WITH CHECK (public.has_role(auth.uid(),'superadmin'));

-- =========================================================
-- DATA PURGE LOG
-- =========================================================
CREATE TABLE public.data_purge_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purge_type TEXT NOT NULL,
  records_affected INTEGER NOT NULL,
  purge_run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  triggered_by TEXT NOT NULL DEFAULT 'auto',
  triggered_by_user UUID REFERENCES auth.users(id)
);
GRANT SELECT ON public.data_purge_log TO authenticated;
GRANT ALL ON public.data_purge_log TO service_role;
ALTER TABLE public.data_purge_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Superadmin sees purge log" ON public.data_purge_log FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'superadmin'));

-- =========================================================
-- WHATSAPP OTPS (server-only)
-- =========================================================
CREATE TABLE public.whatsapp_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed BOOLEAN NOT NULL DEFAULT false,
  locked_until TIMESTAMPTZ,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL DEFAULT 'login',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT ALL ON public.whatsapp_otps TO service_role;
ALTER TABLE public.whatsapp_otps ENABLE ROW LEVEL SECURITY;
-- No policies = no client access. Service role bypasses RLS.
CREATE INDEX idx_otps_phone ON public.whatsapp_otps(phone_number, created_at DESC);

-- =========================================================
-- SEED DEFAULT FREE PLAN + CONFIG
-- =========================================================
INSERT INTO public.plans (plan_name, display_name, price_lkr, display_price_label, max_uploads_per_month, max_flashcards_per_session, flashcard_poll_options, time_gap_poll_options, max_words_to_ai, display_features, is_free, is_active, sort_order, cta_text)
VALUES ('free', 'Free', 0, 'Free forever',
  3, 10, '[5,7,10]'::jsonb,
  '["30 min","1 hour","2 hours","Once daily"]'::jsonb,
  1500,
  '["Up to 3 uploads per month","Max 10 flashcards per session","Standard processing","Delivered to WhatsApp"]'::jsonb,
  true, true, 0, 'Start Free');

INSERT INTO public.config (key, value, description) VALUES
  ('markdown_retention_days', '30'::jsonb, 'Days to retain markdown content before purge'),
  ('welcome_message_template', '"Hi {name}! 👋 I''m Memodrop. Send me a YouTube link or a PDF and I''ll turn it into bite-sized flashcards delivered right here on WhatsApp."'::jsonb, 'Welcome message for new users'),
  ('upgrade_prompt_template', '"You''ve completed your Memodrop session! 🎓 Ready to go deeper? Upgrade for unlimited flashcards and longer content. {payment_link}"'::jsonb, 'Sent after a free session completes'),
  ('payment_reminder_1_template', '"Hi {name}, your Memodrop payment didn''t go through. Update here: {payment_link}. Access continues for 48 hours."'::jsonb, 'First payment failure reminder'),
  ('payment_reminder_2_template', '"Your Memodrop subscription has been paused. Reactivate here: {payment_link}"'::jsonb, 'Final notice'),
  ('plan_activated_template', '"You''re now on {plan_name}! Your upgraded access is active. Send me anything to learn 🚀"'::jsonb, 'Subscription activated'),
  ('plan_expiry_warning_template', '"Heads up — your Memodrop {plan_name} plan ends in 3 days. Renew to keep going: {payment_link}"'::jsonb, 'Plan expiry warning'),
  ('wa_migration_template', '"Hi {name}, your Memodrop lessons will now arrive from this number. Please save it."'::jsonb, 'WhatsApp number migration notice');
