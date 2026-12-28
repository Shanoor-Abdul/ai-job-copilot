alter table public.agent_settings add column if not exists monitor_job_alerts boolean not null default false;
alter table public.agent_settings add column if not exists allow_adaptive_career boolean not null default false;
alter table public.agent_opportunities add column if not exists linkedin_post_urn text;
alter table public.agent_opportunities add column if not exists linkedin_author_urn text;
alter table public.agent_opportunities add column if not exists alert_received_at timestamptz;
alter table public.agent_source_checks drop constraint if exists agent_source_checks_channel_check;
alter table public.agent_source_checks add constraint agent_source_checks_channel_check check(channel in ('personal_feed','hiring_posts','jobs','career_page','public_board','job_alert'));
create table if not exists public.agent_linkedin_oauth (
  user_id uuid primary key references auth.users(id) on delete cascade,
  actor_urn text not null,
  encrypted_access_token text not null,
  expires_at timestamptz not null
);
-- Separate, ephemeral employer browser contexts. No reuse of LinkedIn or job portal cookies.
create table if not exists public.agent_career_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  opportunity_id uuid not null references public.agent_opportunities(id) on delete cascade,
  context_id text,
  session_id text,
  state text not null default 'starting' check(state in ('starting','review','closing')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key(user_id,opportunity_id)
);
alter table public.agent_linkedin_oauth enable row level security;
alter table public.agent_career_sessions enable row level security;
revoke all on public.agent_linkedin_oauth,public.agent_career_sessions from anon,authenticated;
grant all on public.agent_linkedin_oauth,public.agent_career_sessions to service_role;
