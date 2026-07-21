create table public.analysis_job_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_request_id text not null unique
    check (char_length(client_request_id) between 8 and 128),
  job_id text unique
    check (job_id is null or job_id ~ '^[A-Za-z0-9_-]{6,128}$'),
  usage_date date not null,
  daily_slot smallint not null check (daily_slot between 1 and 3),
  reservation_status text not null default 'reserved'
    check (reservation_status in ('reserved', 'active')),
  reserved_until timestamptz not null,
  review_status text not null default 'pending'
    check (review_status in ('pending', 'running', 'succeeded', 'failed')),
  review_provider text check (review_provider is null or review_provider in ('deepseek', 'openai')),
  review_model text,
  review_response_id text,
  review_error_code text,
  input_tokens integer check (input_tokens is null or input_tokens >= 0),
  output_tokens integer check (output_tokens is null or output_tokens >= 0),
  reasoning_tokens integer check (reasoning_tokens is null or reasoning_tokens >= 0),
  review_started_at timestamptz,
  review_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, usage_date, daily_slot),
  check (
    (reservation_status = 'reserved' and job_id is null)
    or (reservation_status = 'active' and job_id is not null)
  )
);

create index analysis_job_access_user_job_idx
  on public.analysis_job_access (user_id, job_id);

create index analysis_job_access_expiry_idx
  on public.analysis_job_access (reservation_status, reserved_until)
  where reservation_status = 'reserved';

alter table public.analysis_job_access enable row level security;

revoke all on table public.analysis_job_access from public, anon, authenticated;
grant select, insert, update, delete on table public.analysis_job_access to service_role;

-- The platform-created event-trigger function must not also be a public RPC.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end
$$;
