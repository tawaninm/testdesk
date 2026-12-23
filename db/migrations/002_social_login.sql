-- 002_social_login: login with Google and GitHub, and verified email addresses.
-- Adds only, so the version of the app that runs while this is applied keeps working.

alter table users alter column password_hash drop not null;  -- null: this account has no password, only Google or GitHub
alter table users add column email_verified_at timestamptz;  -- null: nobody has shown that the address is theirs
update users set email_verified_at = created_at;             -- accounts from before this rule count as verified

-- Who somebody is at a provider. The subject never changes and is never given to another person; an email can be both.
create table oauth_accounts (
  provider    text not null check (provider in ('google', 'github')),
  subject     text not null,
  user_id     uuid not null references users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (provider, subject),
  unique (user_id, provider)                         -- a second person at the same provider never gets in by email
);

-- A login that has gone to the provider and is not back yet. The callback takes the row with DELETE ... RETURNING.
create table oauth_states (
  id            bytea primary key,                   -- sha256 of the state; the raw value is never stored
  provider      text not null check (provider in ('google', 'github')),
  browser_hash  bytea not null,                      -- sha256 of the PKCE code verifier, which only the cookie of that browser holds
  next          text not null,                       -- page of the app to open afterwards, checked before it is stored
  expires_at    timestamptz not null
);
create index oauth_states_expires_at on oauth_states (expires_at);

-- Every start and callback; limits them per IP
create table oauth_attempts (
  id         bigint generated always as identity primary key,
  ip         text not null,
  at         timestamptz not null default now()
);
create index oauth_attempts_ip_at on oauth_attempts (ip, at);

-- Every try to add a member; limits them per person, because the answer tells whether an address has an account
create table member_attempts (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references users(id) on delete cascade,
  at       timestamptz not null default now()
);
create index member_attempts_user_at on member_attempts (user_id, at);

-- Links in verification mails. A link ends after 30 minutes; its row stays for an hour, because the rows are what "Send again" counts.
create table email_tokens (
  id          bytea primary key,                     -- sha256 of the token in the link; the raw value is never stored
  user_id     uuid not null references users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index email_tokens_user_idx on email_tokens (user_id, created_at);
