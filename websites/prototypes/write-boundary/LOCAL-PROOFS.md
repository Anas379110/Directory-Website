# Disposable local PostgreSQL proofs

`node scripts/prove-local-postgres.mjs` runs the 30 gated security tests in
`tests/security/write-boundary-real-route.test.ts`, `write-boundary-local-tls.test.ts`,
`moderation-local-tls.test.ts`, and `startup-readiness-local-tls.test.ts` against two
throwaway PostgreSQL clusters it creates, provisions, and deletes in one run.

## What a green run proves (bounded claim)

The proofs validate the **local shim contract**: schema, roles, RLS policies, durable
write journal behavior, TLS with a locally generated CA, SCRAM password rejection, and
the strict startup readiness checks, all against the SQL in this directory.

A green run does **not** prove production equivalence. Two qualification gaps stay open:

1. **Missing journal DDL.** No numbered migration under `supabase/migrations/` creates
   `directory_internal.write_events`. `local-shim.sql` invents it from the contract in
   `lib/db/write-outcomes.ts` and the assertions in the tests. Live provisioning needs
   an explicit, reviewed source for this table before restricted write mode can run there.
2. **PostgreSQL version mismatch.** The proofs require PostgreSQL 16 or newer:
   `prototypes/moderation/local-only.sql` uses `GRANT ... WITH INHERIT` (syntax added in
   PG 16) and the startup readiness check reads `pg_auth_members.inherit_option` (PG 16+).
   The production host runs an older major version, so the local-only SQL and the strict
   readiness check assume newer-than-production semantics. Qualifying restricted mode for
   production requires re-validating these against the production major version.

## Isolation guarantees

The runner only provisions clusters it created itself under the system temp directory,
binds them to localhost (the socket cluster is Unix-socket only), forwards a minimal
allowlisted environment to child processes (no `DATABASE_URL`, Supabase, or other live
credentials are read or forwarded), and always stops and deletes both clusters in a
`finally` block, including the generated certificates. It accepts no connection string
and cannot target a live database. The disposable login deviations in
`local-fixtures.sql` (LOGIN roles, the fixed throwaway password, the fixture admin) exist
only inside these clusters and are deleted with them.

## Requirements

- PostgreSQL 16+ server binaries: the `embedded-postgres` devDependency (used
  automatically) or `DIRECTORY_LOCAL_PG_BIN=/path/to/bin` with `initdb`, `pg_ctl`, `postgres`.
- `openssl` on PATH for the local CA and server certificate.
- The `pg` npm package (already a project dependency).

## Layout

- `local-shim.sql` - stand-ins for Supabase-provided objects (auth schema/users/functions,
  `anon`/`authenticated`/`service_role`, and `directory_internal.write_events`).
- `local-shim-grants.sql` - grants and the owner-isolation RLS policy for the journal.
- `local-fixtures.sql` - fixture rows and the disposable-only login deviations.
- `local-reset.sql` - restores the fixture baseline between proof suites.
- `scripts/prove-local-postgres.mjs` - orchestrates clusters, provisioning, per-suite
  resets, the moderator-membership toggle the strict readiness check requires, and teardown.
