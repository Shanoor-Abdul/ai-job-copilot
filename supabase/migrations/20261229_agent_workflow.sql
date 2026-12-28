-- Private agent workspace. All mutations go through authenticated server routes.
create table if not exists public.agent_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  interval_minutes integer not null default 300 check (interval_minutes in (30,60,180,300,720)),
  lookback_hours integer not null default 48 check (lookback_hours between 1 and 168),
  mode text not null default 'review' check (mode in ('discover','review','auto_email')),
  min_score integer not null default 75 check (min_score between 0 and 100),
  titles text[] not null default '{}',
  locations text[] not null default '{}',
  candidate_facts text not null default '',
  ai_enabled boolean not null default false,
  next_run_at timestamptz not null default now(),
  lease_until timestamptz,
  lease_id uuid
);
create table if not exists public.agent_opportunities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  portal text not null,
  external_id text,
  canonical_url text not null,
  source_url text not null,
  title text not null,
  company text not null,
  location text not null default '',
  description text not null default '',
  published_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_checked_at timestamptz not null default now(),
  recruiter_email text,
  email_verified boolean not null default false,
  score integer check (score between 0 and 100),
  reasons text[] not null default '{}',
  ai_analysis jsonb,
  status text not null default 'new' check (status in ('new','review','skipped','approved','sending','sent','uncertain','applied','interview','rejected','withdrawn')),
  email_status text not null default 'not_sent' check (email_status in ('not_sent','sending','sent','uncertain')),
  comment_status text not null default 'not_posted' check (comment_status in ('not_posted','posted')),
  gmail_message_id text,
  gmail_thread_id text,
  reply_count integer not null default 0,
  sent_at timestamptz,
  unique(user_id,canonical_url)
);
create index if not exists agent_opportunities_rundate on public.agent_opportunities(user_id,published_at desc);
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','success','partial','failed')),
  report jsonb not null default '{}'
);
create table if not exists public.agent_gmail (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_refresh_token text not null,
  connected_at timestamptz not null default now()
);
-- Permanent send receipt/lock: never automatically retry an ambiguous send.
create table if not exists public.agent_deliveries (
  user_id uuid not null references auth.users(id) on delete cascade,
  dedupe_key text not null,
  opportunity_id uuid not null references public.agent_opportunities(id) on delete cascade,
  status text not null default 'sending' check (status in ('sending','sent','uncertain')),
  created_at timestamptz not null default now(),
  primary key(user_id,dedupe_key)
);
alter table public.agent_settings enable row level security;
alter table public.agent_opportunities enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_gmail enable row level security;
alter table public.agent_deliveries enable row level security;
-- No direct browser writes; the server checks the authenticated owner.
revoke all on public.agent_settings,public.agent_opportunities,public.agent_runs,public.agent_gmail,public.agent_deliveries from anon,authenticated;
grant all on public.agent_settings,public.agent_opportunities,public.agent_runs,public.agent_gmail,public.agent_deliveries to service_role;
create or replace function public.agent_claim(p_user uuid default null)
returns setof public.agent_settings language sql security definer set search_path=public as $$
  with candidate as (
    select user_id from public.agent_settings
    where (lease_until is null or lease_until < now())
      and ((p_user is null and enabled and next_run_at <= now()) or user_id=p_user)
    order by next_run_at limit 1 for update skip locked
  )
  update public.agent_settings s set lease_until=now()+interval '10 minutes',lease_id=gen_random_uuid()
  from candidate c where s.user_id=c.user_id returning s.*;
$$;
revoke all on function public.agent_claim(uuid) from public,anon,authenticated;
grant execute on function public.agent_claim(uuid) to service_role;

-- Greenhouse update timestamps are not publication dates.
update public.jobs set published_at=null where source='greenhouse' and published_at=source_updated_at;
