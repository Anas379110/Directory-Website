# Disposable local PostgreSQL proofs

`node scripts/prove-local-postgres.mjs` runs the 30 gated security tests in
`tests/security/write-boundary-real-route.test.ts`, `write-boundary-local-tls.test.ts`,
`moderation-local-tls.test.ts`, and `startup-readiness-local-tls.test.ts` against two
throwaway PostgreSQL clusters it creates, provisions, and deletes in one run.

A suite only counts as passed when vitest's machine-readable JSON report shows exactly
the expected passed count (12, 9, 4, 5) with zero failed and zero skipped/pending/todo.
An exit code alone cannot distinguish "all green" from "all skipped", so the runner
fails on any count mismatch.

## What a green run proves (bounded claim)

The proofs validate the **local shim contract**: schema, roles, RLS policies, durable
write journal behavior, TLS with a locally generated CA, SCRAM password rejection, and
the strict startup readiness checks, all against the SQL in this directory.

Per-suite scope, so no claim overreaches:

- `write-boundary-real-route` proves route handlers, real RLS, and journal behavior
  through a real `pg.Pool`. It does **not** prove connection configuration: the suite
  hard-wires the socket path, port, and runtime user, so the `DIRECTORY_DB_*` values in
  it are never used. Connection configuration (host, CA pinning, SCRAM, timeouts) is
  what the TLS suites cover separately.
- `write-boundary-local-tls` proves production-shaped pool options, TLS certificate
  verification (untrusted CA and hostname mismatch rejected), SCRAM wrong-password
  rejection, server-enforced timeouts, and journal behavior over TLS.
- `moderation-local-tls` proves the strict readiness check and the moderator capability
  boundary (exact grants, column-limited UPDATE, SECURITY DEFINER audit function).
- `startup-readiness-local-tls` proves the readiness check in verification mode.

A green run does **not** prove production equivalence. Two qualification gaps stay open:

1. **Missing journal DDL.** No numbered migration under `supabase/migrations/` creates
   `directory_internal.write_events`. `local-shim.sql` invents it from the contract in
   `lib/db/write-outcomes.ts` and the assertions in the tests. Live provisioning needs
   an explicit, reviewed source for this table before restricted write mode can run there.
2. **PostgreSQL version mismatch.** The proofs require PostgreSQL 16 or newer:
   `prototypes/moderation/local-only.sql` uses `GRANT ... WITH INHERIT` (syntax added in
   PG 16) and the startup readiness check reads `pg_auth_members.inherit_option` (PG 16+).
   The runner enforces the >= 16 floor and is validated on PG 18.3 (embedded build).
   The production host runs an older major version, so the local-only SQL and the strict
   readiness check assume newer-than-production semantics. Qualifying restricted mode for
   production requires re-validating these against the production major version.

## Shim fidelity gaps (what the shim is not)

`local-shim.sql` is an unverified reconstruction of Supabase-managed objects, shaped
only by what the tests and application code read:

- `auth.uid()` / `auth.role()` read only the legacy `request.jwt.claim.sub` /
  `request.jwt.claim.role` settings. Real Supabase Auth also parses the JSON
  `request.jwt.claims` setting; that path is not modeled or tested.
- `auth.users` is reduced to the columns the migrations touch. No other Supabase auth
  schema objects (sessions, tokens, triggers) exist in the shim.
- The `directory_internal.write_events` shape comes from code and test assertions,
  not from any production schema dump.

A green run shows the application matches the shim, never that production matches it.

## Test-suite properties worth knowing (not runner defects)

- The concurrent same-attempt-ID test accepts `[201, 500]` for both racing responses
  as long as exactly one row exists; a replay check follows. It is deliberately loose
  about which response wins.
- Tests inside a file share database state in order (for example the review 201 then
  409 contract relies on the row the previous assertion created). The runner resets
  before each suite and always runs whole files; running a single test alone can fail.

## Isolation guarantees

The runner only provisions clusters it created itself under the system temp directory,
refuses to start if the fixed proof ports (56439, 6543) are occupied, binds localhost
only (the socket cluster is Unix-socket only), writes the SCRAM-only `pg_hba.conf`
before the TLS cluster's first start (no trust window), forwards a minimal allowlisted
environment to child processes (no `DATABASE_URL`, Supabase, or other live credentials
are read or forwarded), and accepts no connection string. It stops and deletes both
clusters on normal completion, on errors, and on SIGINT/SIGTERM, including the
generated certificates. The disposable login deviations in `local-fixtures.sql`
(LOGIN roles, the fixed throwaway password, the fixture admin) exist only inside these
clusters and are deleted with them.

## Requirements

- PostgreSQL 16+ server binaries: `DIRECTORY_LOCAL_PG_BIN=/path/to/bin` with `initdb`,
  `pg_ctl`, `postgres`, or a one-time local
  `npm install --no-save embedded-postgres@18.3.0-beta.16`.
  The package is deliberately **not** in `package.json`: this repo has no committed
  deployment build configuration (the Render build command lives in the service
  dashboard), and a hosted build that installs devDependencies would fetch PostgreSQL
  server binaries and run their install scripts for no production purpose. Keeping the
  dependency unsaved makes that footprint impossible while staying reproducible.
- `openssl` on PATH for the local CA and server certificate.
- The `pg` npm package (already a project dependency).

## Layout

- `local-shim.sql` - stand-ins for Supabase-provided objects (auth schema/users/functions,
  `anon`/`authenticated`/`service_role`, and `directory_internal.write_events`).
- `local-shim-grants.sql` - grants and the owner-isolation RLS policy for the journal.
- `local-fixtures.sql` - fixture rows and the disposable-only login deviations.
- `local-reset.sql` - restores the fixture baseline between proof suites.
- `scripts/prove-local-postgres.mjs` - orchestrates clusters, provisioning, per-suite
  resets, exact count assertions, the moderator-membership toggle the strict readiness
  check requires, and teardown.
