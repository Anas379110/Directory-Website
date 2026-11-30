-- DISPOSABLE LOCAL PROOFS ONLY. Never apply to any live or shared database.
-- Stands in for objects Supabase provides outside this repo's migrations, so the
-- gated security proofs can run against a throwaway local cluster:
--   * auth schema, auth.users, auth.uid(), auth.role()   (Supabase Auth stand-ins)
--   * anon / authenticated / service_role roles          (Supabase stand-ins)
--   * directory_internal.write_events                    (durable write journal)
-- KNOWN GAP: no numbered migration in this repo creates directory_internal.write_events;
-- this shim follows the contract asserted by the tests and lib/db/write-outcomes.ts.
-- Apply order: shim -> migrations 000*.sql -> prototypes/*/local-only.sql -> local-shim-grants.sql -> local-fixtures.sql
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  aud text,
  role text,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as
$$ select nullif(current_setting('request.jwt.claim.role', true), '')::text $$;
create schema if not exists directory_internal;
create table if not exists directory_internal.write_events (
  record_id uuid not null,
  owner_id uuid not null,
  kind text not null,
  phase text not null,
  request_hash text,
  created_at timestamptz not null default now(),
  unique (record_id, phase)
);
