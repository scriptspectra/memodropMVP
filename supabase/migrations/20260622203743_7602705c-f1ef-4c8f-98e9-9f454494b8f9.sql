ALTER TABLE public.quizzes ADD COLUMN wasender_message_id text;
CREATE INDEX idx_quizzes_wasender_message_id ON public.quizzes(wasender_message_id) WHERE wasender_message_id IS NOT NULL;