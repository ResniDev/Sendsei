-- Sendsei job store. NOT APPLIED YET (Jul 20). Run in the Supabase SQL editor.
-- Analyses are JSON documents — no per-frame rows. Service-role key only on
-- the server; RLS stays enabled with no anon policies until auth exists.

create table if not exists routes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  holds       jsonb not null,            -- the hold map used for analysis
  created_at  timestamptz not null default now()
);

create table if not exists consents (
  id          uuid primary key default gen_random_uuid(),
  description text not null,             -- who consented, for which footage
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create table if not exists attempts (
  id          uuid primary key default gen_random_uuid(),
  route_id    uuid references routes (id),
  kind        text not null check (kind in ('failed', 'reference')),
  object_key  text not null,             -- R2 key; bytes never live here
  consent_id  uuid references consents (id),
  uploaded_at timestamptz not null default now(),
  delete_after timestamptz not null      -- retention: source 24-48 h
);

create table if not exists analysis_jobs (
  job_id      text primary key,          -- job-YYYYMMDDHHMMSS-xxxxxx
  contract_version text not null,
  state       text not null check
              (state in ('uploading','queued','processing','reviewing',
                         'succeeded','failed')),
  progress    jsonb,                     -- {stage, percent, updated_at}
  failed_attempt_id    uuid references attempts (id),
  reference_attempt_id uuid references attempts (id),
  error       jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists analyses (
  id          uuid primary key default gen_random_uuid(),
  job_id      text references analysis_jobs (job_id) on delete cascade,
  pipeline_version text not null,
  evidence_hash    text not null,        -- sha256 stamped by the pipeline
  result_key  text not null,             -- R2 key of cv_evidence.json
  reel_key    text,                      -- R2 key of review_reel.mp4 (optional)
  review      jsonb,                     -- GPT/stub review document
  created_at  timestamptz not null default now(),
  delete_after timestamptz not null      -- retention: derivatives 7 days
);

create index if not exists analysis_jobs_state_idx on analysis_jobs (state);
create index if not exists analyses_job_idx on analyses (job_id);
create unique index if not exists analyses_job_unique on analyses (job_id);
  -- idempotency: re-running a job upserts one analysis row, never duplicates

alter table routes enable row level security;
alter table consents enable row level security;
alter table attempts enable row level security;
alter table analysis_jobs enable row level security;
alter table analyses enable row level security;
