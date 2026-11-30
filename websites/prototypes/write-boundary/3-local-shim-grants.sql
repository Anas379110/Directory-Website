-- DISPOSABLE LOCAL PROOFS ONLY. Never apply to any live or shared database.
-- Pairs the shim's directory_internal.write_events with the write-boundary roles.
-- Apply AFTER prototypes/write-boundary/local-only.sql has created the roles.
grant usage on schema directory_internal to directory_app_writer;
grant select, insert on directory_internal.write_events to directory_app_writer;
alter table directory_internal.write_events enable row level security;
drop policy if exists write_events_owner on directory_internal.write_events;
create policy write_events_owner on directory_internal.write_events for all to directory_app_writer
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
