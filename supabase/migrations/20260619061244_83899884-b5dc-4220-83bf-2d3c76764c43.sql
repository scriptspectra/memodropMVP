insert into public.config (key, value, description)
values (
  'content_limit_template',
  '"Heads up: your plan''s content limit meant I only covered {percent}% of the transcript (ending around \"{ending_quote}\"). Upgrade to include the rest."'::jsonb,
  'Sent after a study set is generated when the source was truncated by the plan''s content limit. Placeholders: {percent}, {ending_quote}.'
)
on conflict (key) do nothing;