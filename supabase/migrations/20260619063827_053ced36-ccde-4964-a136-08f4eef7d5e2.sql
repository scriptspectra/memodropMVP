UPDATE public.config
SET value = to_jsonb('👋 Welcome to Memodrop, {name}! I turn YouTube videos and PDFs into bite-sized flashcards delivered right here on WhatsApp, no app needed.

To get started, just send me a YouTube link or upload a PDF you want to learn from. 🚀'::text)
WHERE key = 'welcome_message_template'
  AND (value::text LIKE '%—%' OR value::text LIKE '%–%');