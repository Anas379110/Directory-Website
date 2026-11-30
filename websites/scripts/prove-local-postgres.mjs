#!/usr/bin/env node
/**
 * prove-local-postgres.mjs — disposable local PostgreSQL runner for the gated security proofs.
 *
 * WHAT THIS PROVES (bounded claim): the 30 gated tests in tests/security/*-local-*.test.ts
 * pass against throwaway local PostgreSQL clusters shaped by prototypes/write-boundary/local-*.sql.
 * That validates the local shim contract (schema, roles, RLS, TLS, SCRAM, readiness checks).
 * It does NOT prove production equivalence or compatibility with the production PostgreSQL
 * version; those remain open qualification gaps (see LOCAL-PROOFS.md):
 *   1. No numbered migration creates directory_internal.write_events; the shim invents it.
 *   2. Local proofs require PG 16+ (GRANT ... WITH INHERIT syntax, pg_auth_members.inherit_option),
 *      while the production host runs an older major version. Validated on PG 18.3.
 *
 * A suite only counts as passed when its machine-readable JSON report shows exactly the
 * expected number of passed tests with zero failed, skipped, pending or todo tests; an
 * all-skipped suite fails the runner (an exit code alone cannot distinguish that).
 *
 * ISOLATION: this script only ever provisions clusters it created itself under os.tmpdir(),
 * refuses to start if the fixed proof ports are already occupied, listens on localhost only
 * (the socket cluster has no TCP at all), writes the SCRAM-only pg_hba.conf before the TLS
 * cluster's first start, forwards a minimal allowlisted environment to child processes (no
 * DATABASE_URL, Supabase, or other live credentials are read or forwarded), accepts no
 * connection string, and stops and deletes both clusters on normal exit, on errors, and on
 * SIGINT/SIGTERM. It cannot target a live database.
 *
 * REQUIREMENTS: PostgreSQL 16+ server binaries (initdb/pg_ctl/postgres) via
 * DIRECTORY_LOCAL_PG_BIN or a local `npm install --no-save embedded-postgres@18.3.0-beta.16`
 * (kept out of package.json so deployment builds never fetch PG binaries; see LOCAL-PROOFS.md),
 * openssl on PATH, and the pg npm package (already a project dependency).
 *
 * USAGE: node scripts/prove-local-postgres.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const MIN_PG_MAJOR = 16;

function resolvePgBin() {
  if (process.env.DIRECTORY_LOCAL_PG_BIN) return process.env.DIRECTORY_LOCAL_PG_BIN;
  try {
    // The platform packages do not export their package.json, so resolve through
    // the main package's entry point and walk up to the node_modules root.
    const mainEntry = require.resolve('embedded-postgres');
    const modulesRoot = mainEntry.slice(0, mainEntry.lastIndexOf('node_modules') + 'node_modules'.length);
    return path.join(modulesRoot, '@embedded-postgres', `${process.platform}-${process.arch}`, 'native', 'bin');
  } catch {
    return null;
  }
}

function pgVersion(pgBin) {
  const out = execFileSync(path.join(pgBin, 'postgres'), ['--version'], { encoding: 'utf8' });
  const match = out.match(/(\d+)(?:\.(\d+))?/);
  return { major: Number(match?.[1] ?? 0), label: out.trim() };
}

function run(bin, args, options = {}) {
  return execFileSync(bin, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options });
}

function pgEnv(libDir) {
  return { PATH: process.env.PATH, HOME: process.env.HOME, LD_LIBRARY_PATH: libDir };
}

function startCluster({ pgBin, libDir, dataDir, extraConf, hbaContent }) {
  run(path.join(pgBin, 'initdb'), ['-D', dataDir, '-U', os.userInfo().username, '--auth=trust', '-E', 'UTF8'], { env: pgEnv(libDir) });
  fs.appendFileSync(path.join(dataDir, 'postgresql.conf'), extraConf);
  // Write authentication rules BEFORE the first start so no trust window ever exists.
  if (hbaContent) fs.writeFileSync(path.join(dataDir, 'pg_hba.conf'), hbaContent);
  run(path.join(pgBin, 'pg_ctl'), ['-D', dataDir, '-l', path.join(dataDir, 'server.log'), '-w', 'start'], { env: pgEnv(libDir) });
}

function stopCluster(pgBin, libDir, dataDir) {
  try {
    run(path.join(pgBin, 'pg_ctl'), ['-D', dataDir, '-m', 'immediate', 'stop'], { env: pgEnv(libDir) });
  } catch {
    console.error(`warning: could not stop cluster at ${dataDir}; an orphan postgres process may remain`);
  }
}

async function portFree(port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(true));
  });
}

async function sql(pool, file) {
  await pool.query(fs.readFileSync(file, 'utf8'));
}

async function provision(pool) {
  const wb = path.join(repoRoot, 'prototypes', 'write-boundary');
  await sql(pool, path.join(wb, 'local-shim.sql'));
  const migrationsDir = path.join(repoRoot, 'supabase', 'migrations');
  for (const file of fs.readdirSync(migrationsDir).filter(name => /^000.*\.sql$/.test(name)).sort()) {
    await sql(pool, path.join(migrationsDir, file));
  }
  await sql(pool, path.join(wb, 'local-only.sql'));
  await sql(pool, path.join(repoRoot, 'prototypes', 'moderation', 'local-only.sql'));
  await sql(pool, path.join(wb, 'local-shim-grants.sql'));
  await sql(pool, path.join(wb, 'local-fixtures.sql'));
}

function vitest(file, extraEnv, reportPath) {
  // Allowlisted child environment: no live credentials can leak into the proofs.
  // PGUSER pins the admin connection's default user (pg otherwise reads USER from the environment).
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', PGUSER: os.userInfo().username, ...extraEnv };
  const bin = path.join(repoRoot, 'node_modules', '.bin', 'vitest');
  const result = spawnSync(bin, ['run', file, '--reporter=json', `--outputFile=${reportPath}`], { cwd: repoRoot, env, stdio: ['ignore', 'ignore', 'inherit'] });
  if (result.status !== 0 && !fs.existsSync(reportPath)) return { ok: false, reason: `vitest exited ${result.status} without a JSON report` };
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  return {
    ok: result.status === 0,
    reason: result.status === 0 ? null : `vitest exited ${result.status}`,
    counts: {
      passed: report.numPassedTests,
      failed: report.numFailedTests,
      // This vitest version reports skipped tests as pending and has no numSkippedTests field.
      skipped: (report.numSkippedTests ?? 0) + (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0),
    },
  };
}

async function main() {
  const pgBin = resolvePgBin();
  if (!pgBin || !fs.existsSync(path.join(pgBin, 'initdb'))) {
    console.error('PostgreSQL 16+ server binaries not found. Run `npm install --no-save embedded-postgres@18.3.0-beta.16` (kept out of package.json so deployment builds never fetch PG binaries) or set DIRECTORY_LOCAL_PG_BIN to a directory containing initdb, pg_ctl and postgres.');
    process.exit(2);
  }
  const version = pgVersion(pgBin);
  if (version.major < MIN_PG_MAJOR) {
    console.error(`PostgreSQL ${MIN_PG_MAJOR}+ required for the local proofs (GRANT ... WITH INHERIT syntax, pg_auth_members.inherit_option); found: ${version.label}. Validated on PG 18.3.`);
    process.exit(2);
  }
  try { run('openssl', ['version']); } catch {
    console.error('openssl is required on PATH for the local TLS certificates.');
    process.exit(2);
  }
  for (const port of [56439, 6543]) {
    if (!(await portFree(port))) {
      console.error(`Port ${port} on 127.0.0.1 is already in use. The proofs use fixed ports; free it and re-run. Nothing was started or changed.`);
      process.exit(2);
    }
  }
  const libDir = path.join(pgBin, '..', 'lib');
  const { Client } = require('pg');

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-prove-local-'));
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-tls-local-'));
  const socketCluster = { data: path.join(work, 'data-socket'), sock: path.join(work, 'sock') };
  const tlsCluster = { data: path.join(work, 'data-tls'), sock: path.join(certDir, 'sock') };
  fs.mkdirSync(socketCluster.sock, { recursive: true });
  fs.mkdirSync(tlsCluster.sock, { recursive: true });

  const results = [];
  let socketStarted = false;
  let tlsStarted = false;
  const cleanup = () => {
    if (socketStarted) { stopCluster(pgBin, libDir, socketCluster.data); socketStarted = false; }
    if (tlsStarted) { stopCluster(pgBin, libDir, tlsCluster.data); tlsStarted = false; }
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(certDir, { recursive: true, force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      console.error(`\n${signal} received; stopping disposable clusters and removing temp dirs`);
      cleanup();
      process.exit(1);
    });
  }
  try {
    // Socket cluster: Unix-socket only (no TCP), port 56439 (constant asserted by the tests).
    startCluster({
      pgBin, libDir, dataDir: socketCluster.data,
      extraConf: `\nport=56439\nlisten_addresses=''\nunix_socket_directories='${socketCluster.sock}'\n`,
    });
    socketStarted = true;
    // TLS cluster: localhost:6543 with SCRAM-only hostssl from the first start (no trust window),
    // real CA-signed certificate for localhost, plus an untrusted CA for negative checks.
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certDir, 'ca.key'), '-out', path.join(certDir, 'ca.crt'), '-days', '2', '-subj', '/CN=Directory Local Test CA'], { stdio: 'ignore' });
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certDir, 'other-ca.key'), '-out', path.join(certDir, 'other-ca.crt'), '-days', '2', '-subj', '/CN=Other CA'], { stdio: 'ignore' });
    execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certDir, 'server.key'), '-out', path.join(certDir, 'server.csr'), '-subj', '/CN=localhost'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(certDir, 'san.ext'), 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n');
    execFileSync('openssl', ['x509', '-req', '-in', path.join(certDir, 'server.csr'), '-CA', path.join(certDir, 'ca.crt'), '-CAkey', path.join(certDir, 'ca.key'), '-CAcreateserial', '-out', path.join(certDir, 'server.crt'), '-days', '2', '-extfile', path.join(certDir, 'san.ext')], { stdio: 'ignore' });
    fs.chmodSync(path.join(certDir, 'server.key'), 0o600);
    startCluster({
      pgBin, libDir, dataDir: tlsCluster.data,
      extraConf: `\nport=6543\nlisten_addresses='localhost'\nunix_socket_directories='${tlsCluster.sock}'\nssl=on\nssl_cert_file='${path.join(certDir, 'server.crt')}'\nssl_key_file='${path.join(certDir, 'server.key')}'\n`,
      hbaContent: [
        'local   all      all                 trust',
        'hostssl all     all  127.0.0.1/32   scram-sha-256',
        'hostssl all     all  ::1/128        scram-sha-256',
        'hostnossl all   all  127.0.0.1/32   reject',
        'hostnossl all   all  ::1/128        reject',
        '',
      ].join('\n'),
    });
    tlsStarted = true;

    const socketAdmin = new Client({ host: socketCluster.sock, port: 56439, database: 'postgres' });
    const tlsAdmin = new Client({ host: tlsCluster.sock, port: 6543, database: 'postgres' });
    await socketAdmin.connect();
    await tlsAdmin.connect();
    await provision(socketAdmin);
    await provision(tlsAdmin);

    const resetFile = path.join(repoRoot, 'prototypes', 'write-boundary', 'local-reset.sql');
    const reset = admin => sql(admin, resetFile);
    const tlsEnv = { DIRECTORY_LOCAL_TLS_PROOF: '1', DIRECTORY_LOCAL_TLS_CERT_DIR: certDir };
    const setModeratorMembership = granted => tlsAdmin.query(
      granted
        ? 'grant directory_app_moderator to "directory_app_runtime.local" with inherit false, set true, admin false'
        : 'revoke directory_app_moderator from "directory_app_runtime.local"',
    );

    const suites = [
      ['write-boundary real route (socket)', 'tests/security/write-boundary-real-route.test.ts', { DIRECTORY_LOCAL_PG_SOCKET: socketCluster.sock }, [socketAdmin], undefined, 12],
      ['write-boundary over TLS', 'tests/security/write-boundary-local-tls.test.ts', tlsEnv, [tlsAdmin], undefined, 9],
      ['moderation over TLS', 'tests/security/moderation-local-tls.test.ts', tlsEnv, [tlsAdmin], true, 4],
      ['startup readiness over TLS', 'tests/security/startup-readiness-local-tls.test.ts', { ...tlsEnv, DIRECTORY_STARTUP_LOCAL_TLS_PROOF: '1' }, [tlsAdmin], false, 5],
    ];
    for (const [label, file, env, admins, moderator, expected] of suites) {
      if (moderator !== undefined) await setModeratorMembership(moderator);
      for (const admin of admins) await reset(admin);
      console.log(`\n=== ${label} ===`);
      const reportPath = path.join(work, `report-${results.length}.json`);
      const outcome = vitest(file, env, reportPath);
      const counts = outcome.counts ?? { passed: 0, failed: 0, skipped: expected };
      // A suite passes only on exact expected counts: an all-skipped or partial suite fails.
      const exact = outcome.ok && counts.passed === expected && counts.failed === 0 && counts.skipped === 0;
      console.log(`${exact ? 'ok' : 'FAILED'}: ${counts.passed}/${expected} passed, ${counts.failed} failed, ${counts.skipped} skipped/pending/todo${outcome.reason ? ` (${outcome.reason})` : ''}`);
      results.push([label, exact, counts, expected]);
    }

    await socketAdmin.end();
    await tlsAdmin.end();
  } finally {
    cleanup();
  }

  let failed = false;
  console.log(`\n=== disposable local proof summary (${version.label}) ===`);
  for (const [label, ok, counts, expected] of results) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  (${counts.passed}/${expected} passed, ${counts.failed} failed, ${counts.skipped} skipped)`);
    failed ||= !ok;
  }
  console.log('Scope: local shim contract only - not production equivalence or production PG-version compatibility.');
  if (failed) process.exit(1);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
