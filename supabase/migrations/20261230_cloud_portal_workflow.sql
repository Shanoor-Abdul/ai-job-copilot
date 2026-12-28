-- Cloud Browserbase contexts and per-portal source monitoring.
alter table public.agent_settings add column if not exists portal_monitoring boolean not null default false;
alter table public.agent_settings add column if not exists enabled_portals text[] not null default '{}';
alter table public.agent_settings add column if not exists allow_browser_preparation boolean not null default false;
alter table public.agent_settings add column if not exists allow_portal_submit boolean not null default false;
alter table public.agent_settings add column if not exists allow_comment boolean not null default false;
alter table public.agent_settings add column if not exists form_facts jsonb not null default '{}';

alter table public.agent_opportunities add column if not exists recruiter_name text;
alter table public.agent_opportunities add column if not exists discovery_channel text not null default 'manual';
alter table public.agent_opportunities add column if not exists application_channel text;
alter table public.agent_opportunities add column if not exists application_url text;
alter table public.agent_opportunities add column if not exists applied_at timestamptz;
alter table public.agent_opportunities add column if not exists application_confirmation text;
alter table public.agent_opportunities add column if not exists comment_posted_at timestamptz;
alter table public.agent_opportunities add column if not exists comment_evidence text;
update public.agent_opportunities set application_channel='email',applied_at=sent_at,application_confirmation=gmail_message_id
where email_status='sent' and application_channel is null;

create table if not exists public.agent_portal_connections (
  user_id uuid not null references auth.users(id) on delete cascade,
  portal text not null,
  context_id text,
  manual_session_id text,
  manual_expires_at timestamptz,
  status text not null default 'not_connected' check(status in ('not_connected','login_pending','connected','needs_login','disconnect_pending')),
  lease_id uuid,
  lease_until timestamptz,
  last_checked_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key(user_id,portal)
);
create table if not exists public.agent_source_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  run_id uuid references public.agent_runs(id) on delete set null,
  portal text not null,
  channel text not null check(channel in ('personal_feed','hiring_posts','jobs','career_page','public_board')),
  status text not null check(status in ('success','partial','blocked','failed','not_configured')),
  discovered integer not null default 0,
  new_count integer not null default 0,
  duplicates integer not null default 0,
  unknown_dates integer not null default 0,
  old_count integer not null default 0,
  detail text,
  checked_at timestamptz not null default now()
);
create index if not exists agent_source_checks_user_time on public.agent_source_checks(user_id,checked_at desc);
create table if not exists public.agent_application_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  opportunity_id uuid references public.agent_opportunities(id) on delete set null,
  company text not null,
  job_title text not null,
  portal text not null,
  channel text not null check(channel in ('email','portal','career_page','comment')),
  outcome text not null check(outcome in ('confirmed','user_confirmed','prepared','blocked','uncertain','failed','duplicate')),
  destination text,
  evidence text,
  created_at timestamptz not null default now()
);
create index if not exists agent_application_events_user_time on public.agent_application_events(user_id,created_at desc);
-- Idempotent backfill for previously confirmed emails:
insert into public.agent_application_events(user_id,opportunity_id,company,job_title,portal,channel,outcome,destination,evidence,created_at)
select o.user_id,o.id,o.company,o.title,o.portal,'email','confirmed',o.recruiter_email,o.gmail_message_id,coalesce(o.sent_at,now())
from public.agent_opportunities o where o.email_status='sent' and not exists (
  select 1 from public.agent_application_events e where e.opportunity_id=o.id and e.channel='email' and e.outcome='confirmed'
);
alter table public.agent_portal_connections enable row level security;
alter table public.agent_source_checks enable row level security;
alter table public.agent_application_events enable row level security;
revoke all on public.agent_portal_connections,public.agent_source_checks,public.agent_application_events from anon,authenticated;
grant all on public.agent_portal_connections,public.agent_source_checks,public.agent_application_events to service_role;

-- Exclusive context reservation across manual login, preparation and scheduled browser workers.
create or replace function public.agent_portal_claim(p_user uuid,p_portal text)
returns setof public.agent_portal_connections language sql security definer set search_path=public as $$
  update public.agent_portal_connections set lease_id=gen_random_uuid(),lease_until=now()+interval '10 minutes'
  where user_id=p_user and portal=p_portal and (lease_until is null or lease_until<now())
  returning *;
$$;
revoke all on function public.agent_portal_claim(uuid,text) from public,anon,authenticated;
grant execute on function public.agent_portal_claim(uuid,text) to service_role;
alter table public.agent_opportunities add column if not exists planned_channel text check(planned_channel in ('portal','career_page'));
alter table public.agent_opportunities add column if not exists application_portal text;
create table if not exists public.agent_comment_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  opportunity_id uuid not null references public.agent_opportunities(id) on delete cascade,
  outcome text not null default 'uncertain' check(outcome in ('uncertain','confirmed')),
  created_at timestamptz not null default now(),
  primary key(user_id,opportunity_id)
);
alter table public.agent_comment_attempts enable row level security;
revoke all on public.agent_comment_attempts from anon,authenticated;
grant all on public.agent_comment_attempts to service_role;
alter table public.agent_settings add column if not exists allow_discovered_email boolean not null default false;
alter table public.agent_opportunities add column if not exists public_cv_request boolean not null default false;
