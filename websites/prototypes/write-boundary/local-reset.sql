-- DISPOSABLE LOCAL PROOFS ONLY. Restores the fixture baseline between proof suites.
delete from public.moderation_log;
delete from public.reviews;
delete from public.businesses where id <> '33333333-3333-4333-8333-333333333333';
delete from directory_internal.write_events;
