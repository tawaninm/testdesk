-- 003_api_tokens: keys for programs, each for one project. Adds only, so the version of the app that runs while this is
-- applied keeps working.

create table api_tokens (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references projects(id) on delete cascade,
  name               text not null check (length(name) between 1 and 80),
  scope              text not null check (scope in ('read', 'write')),
  token_hash         bytea not null unique,          -- sha256 of the token; the token itself is shown once and never stored
  prefix             text not null,                  -- its first 9 characters, to tell tokens apart in the list and in the log
  created_by         uuid not null references users(id),  -- what the token does is done in this person's name
  created_at         timestamptz not null default now(),
  last_used_at       timestamptz,
  revoked_at         timestamptz,
  -- Limit per token: one UPDATE counts the request and starts a new minute when the old one is over
  window_started_at  timestamptz not null default now(),
  window_count       integer not null default 0
);
create index api_tokens_project_idx on api_tokens (project_id, created_at desc) where revoked_at is null;
