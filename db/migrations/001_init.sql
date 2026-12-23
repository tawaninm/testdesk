-- 001_init: first schema. Add-only from here: later changes go in new files, never edit this one.
-- Postgres 16+ (Neon). gen_random_uuid() is built in since Postgres 13.

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null,
  password_hash text not null,                       -- argon2id or bcrypt string, never the password
  display_name  text not null check (length(display_name) between 1 and 80),
  created_at    timestamptz not null default now()
);
create unique index users_email_key on users (lower(email));

create table sessions (
  id           bytea primary key,                    -- sha256 of the cookie value; the raw value is never stored
  user_id      uuid not null references users(id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null
);
create index sessions_user_idx on sessions (user_id);

-- Failed logins per email and per IP for the rate limit (serverless: no shared memory between instances)
create table login_attempts (
  id         bigint generated always as identity primary key,
  email      text not null,
  ip         text not null,
  at         timestamptz not null default now()
);
create index login_attempts_email_at on login_attempts (lower(email), at);
create index login_attempts_ip_at on login_attempts (ip, at);

-- Every sign-up asked for, made or refused; limits them per IP
create table signup_attempts (
  id         bigint generated always as identity primary key,
  ip         text not null,
  at         timestamptz not null default now()
);
create index signup_attempts_ip_at on signup_attempts (ip, at);

create table projects (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(name) between 1 and 120),
  description   text not null default '',
  next_case_no  integer not null default 1,          -- TC-n keys, taken with UPDATE ... RETURNING
  next_bug_no   integer not null default 1,          -- BUG-n keys
  created_by    uuid not null references users(id),
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create table members (
  project_id  uuid not null references projects(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  role        text not null check (role in ('owner', 'member')),
  added_at    timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index members_user_idx on members (user_id);

create table test_cases (
  id               uuid primary key default gen_random_uuid(),
  project_id       uuid not null references projects(id) on delete cascade,
  case_no          integer not null,
  title            text not null check (length(title) between 1 and 200),
  preconditions    text not null default '',
  steps            jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 50),
  expected_result  text not null,
  priority         text not null check (priority in ('low', 'medium', 'high', 'critical')),
  tags             text[] not null default '{}',
  created_by       uuid not null references users(id),
  updated_by       uuid not null references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (project_id, case_no)
);
create index test_cases_project_idx on test_cases (project_id, updated_at desc) where deleted_at is null;
create index test_cases_tags_idx on test_cases using gin (tags);

create table runs (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  name        text not null check (length(name) between 1 and 200),
  type        text not null check (type in ('regression', 'smoke', 'uat')),
  status      text not null default 'open' check (status in ('open', 'closed')),
  created_by  uuid not null references users(id),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  check ((status = 'closed') = (closed_at is not null))
);
create index runs_project_idx on runs (project_id, created_at desc);

-- A copy of the test case taken when the run starts: later edits to the case do not change history
create table run_cases (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid not null references runs(id) on delete cascade,
  case_id          uuid references test_cases(id) on delete set null,
  title            text not null,
  preconditions    text not null,
  steps            jsonb not null,
  expected_result  text not null,
  priority         text not null check (priority in ('low', 'medium', 'high', 'critical')),
  result           text not null default 'untested' check (result in ('untested', 'pass', 'fail', 'blocked', 'skipped')),
  note             text not null default '',
  version          integer not null default 0,       -- optimistic concurrency: UPDATE ... WHERE version = $n
  updated_by       uuid references users(id),
  updated_at       timestamptz not null default now(),
  position         integer not null,
  unique (run_id, case_id)
);
create index run_cases_run_idx on run_cases (run_id, position);

create table bugs (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references projects(id) on delete cascade,
  bug_no              integer not null,
  title               text not null check (length(title) between 1 and 200),
  steps_to_reproduce  text not null,
  expected            text not null,
  actual              text not null,
  severity            text not null check (severity in ('minor', 'major', 'critical', 'blocker')),
  status              text not null default 'open'
                      check (status in ('open', 'in_progress', 'fixed', 'verified', 'closed', 'reopened')),
  run_case_id         uuid references run_cases(id) on delete set null,
  idempotency_key     uuid not null,
  created_by          uuid not null references users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  unique (project_id, bug_no),
  unique (project_id, idempotency_key)               -- same create request twice gives one bug
);
create index bugs_project_idx on bugs (project_id, status, severity) where deleted_at is null;

create table activity (
  id          bigint generated always as identity primary key,
  project_id  uuid not null references projects(id) on delete cascade,
  kind        text not null check (kind in ('case_edited', 'result_set', 'bug_moved', 'bug_created', 'run_closed')),
  label       text not null,
  actor_id    uuid not null references users(id),
  at          timestamptz not null default now()
);
create index activity_project_idx on activity (project_id, at desc);
