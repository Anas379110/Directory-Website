-- DISPOSABLE LOCAL PROOFS ONLY. Never apply to any live or shared database.
-- DEVIATION FROM LIVE PROVISIONING (local clusters only, deleted with them):
--   * directory_app_runtime gets LOGIN here; live provisioning keeps NOLOGIN.
--   * a disposable TLS login role "directory_app_runtime.local" with a fixed
--     throwaway password exists only so the SCRAM proofs have credentials to test.
--   * one fixture user carries admin metadata so the startup checks can verify
--     the admin path (public.is_admin reads raw_app_meta_data).
-- The PG16+ GRANT variant (inherit false, set true) matches the strict startup
-- readiness check; on PG15-era servers plain GRANT inherits implicitly.
alter role directory_app_runtime login;
create role "directory_app_runtime.local" login password 'local-disposable-fixture-only' noinherit nobypassrls;
grant directory_app_writer to "directory_app_runtime.local" with inherit false, set true, admin false;
insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111','a@fixture.local'),
  ('22222222-2222-4222-8222-222222222222','b@fixture.local')
on conflict (id) do nothing;
update auth.users set raw_app_meta_data='{"role":"admin"}'::jsonb where id='11111111-1111-4111-8111-111111111111';
insert into categories (id, name) values ('55555555-5555-4555-8555-555555555555','Fixture Category') on conflict (id) do nothing;
insert into businesses (id, owner_id, name, category_id, status) values
  ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','Fixture Approved Co','55555555-5555-4555-8555-555555555555','approved')
on conflict (id) do nothing;
