import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { Pool } from 'pg';
import { NextRequest } from 'next/server';
import { prepareNextWriteRoutes, type WriterPoolOptions } from '../../lib/db/write-config';
import { postgresOutcomeStore, inspectWriteAttempt } from '../../lib/db/write-outcomes';
import { withWriterIdentity } from '../../lib/db/writer-transaction';

const enabled = process.env.DIRECTORY_LOCAL_TLS_PROOF === '1';
// These are disposable local fixture identities, not provider credentials.
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const category = '55555555-5555-4555-8555-555555555555';
const approved = '33333333-3333-4333-8333-333333333333';

describe.skipIf(!enabled)('local TLS production-config route factory, real pg and RLS', () => {
  let pool: Pool;
  let options: WriterPoolOptions;
  let currentOwner = owner;
  let tokenAccepted = true;
  let handlers: ReturnType<typeof prepareNextWriteRoutes>;
  let ca: string;
  beforeAll(() => {
    const certDir = process.env.DIRECTORY_LOCAL_TLS_CERT_DIR;
    if (!certDir?.startsWith('/tmp/directory-tls-local-')) throw new Error('Local fixture directory required');
    ca = readFileSync(certDir + '/ca.crt', 'utf8');
    handlers = prepareNextWriteRoutes({
      env: {
        DIRECTORY_WRITE_MODE: 'restricted', DIRECTORY_DB_HOST: 'localhost', DIRECTORY_DB_PORT: '6543',
        DIRECTORY_DB_USER: 'directory_app_runtime.local', DIRECTORY_DB_PASSWORD: 'local-disposable-fixture-only', DIRECTORY_DB_CA: ca,
      },
      createPool: input => { options = input; pool = new Pool(input); return pool; },
      outcomes: {
        intent: event => postgresOutcomeStore(pool).intent(event),
        settle: event => postgresOutcomeStore(pool).settle(event),
      },
      dependencies: {
        getUser: async () => ({ id: currentOwner }), checkLimit: () => null,
        verifyBusinessToken: async () => tokenAccepted,
      },
      legacy: {
        business: async () => { throw new Error('Legacy fallback forbidden'); },
        review: async () => { throw new Error('Legacy fallback forbidden'); },
      },
    });
  });
  afterAll(async () => { if (pool) await pool.end(); });
  const request = (payload: unknown, id?: string) => new NextRequest('http://localhost/api/businesses', {
    method: 'POST', body: JSON.stringify(payload), headers: id ? { 'x-write-attempt-id': id } : {},
  });
  const company = { name: 'Local TLS fixture', categoryId: category, turnstileToken: 'simulated-local-token' };

  it('uses exact production TLS, bounded pool, and timeout settings without replacing pg', async () => {
    expect(options.ssl).toEqual({ rejectUnauthorized: true, servername: 'localhost', ca });
    expect(options).toMatchObject({ host: 'localhost', port: 6543, max: 2, connectionTimeoutMillis: 12000, idleTimeoutMillis: 5000, statement_timeout: 8000, query_timeout: 10000 });
    const client = await pool.connect();
    try {
      const tls = await client.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
      expect(tls.rows[0].ssl).toBe(true); expect(tls.rows[0].version).toMatch(/^TLSv1\.[23]$/);
      const settings = await client.query('SHOW statement_timeout'); expect(settings.rows[0].statement_timeout).toBe('8s');
    } finally { client.release(); }
  });
  it('rejects a certificate signed by an untrusted CA before any application operation', async () => {
    const wrong = new Pool({ ...options, ssl: { ...options.ssl, ca: readFileSync(process.env.DIRECTORY_LOCAL_TLS_CERT_DIR + '/other-ca.crt', 'utf8') } });
    try {
      const code = await wrong.connect().then(client => { client.release(true); return 'unexpected-success'; }, error => error.code);
      expect(code).toBe('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
    } finally { await wrong.end(); }
  });
  it('rejects a trusted DNS-only certificate for a nonmatching connection host', async () => {
    const wrong = new Pool({ ...options, host: '127.0.0.1', ssl: { ...options.ssl, servername: '127.0.0.1' } });
    try {
      const code = await wrong.connect().then(client => { client.release(true); return 'unexpected-success'; }, error => error.code);
      expect(code).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    } finally { await wrong.end(); }
  });
  it('rejects a wrong local SCRAM password rather than falling back to trust', async () => {
    const wrong = new Pool({ ...options, password: 'wrong-local-fixture' });
    try {
      const code = await wrong.connect().then(client => { client.release(true); return 'unexpected-success'; }, error => error.code);
      expect(code).toBe('28P01');
    } finally { await wrong.end(); }
  });
  it('enforces the real server statement timeout and returns a clean connection after rollback', async () => {
    await expect(withWriterIdentity(pool, owner, client => client.query('SELECT pg_sleep(9)'))).rejects.toMatchObject({ code: '57014' });
    const client = await pool.connect();
    try {
      const result = await client.query("SELECT current_user,coalesce(current_setting('request.jwt.claim.sub',true),'') sub");
      expect(result.rows[0]).toEqual({ current_user: 'directory_app_runtime.local', sub: '' });
    } finally { client.release(); }
  });
  it('writes through durable journal and returns one stable result over TLS', async () => {
    currentOwner = owner;
    const id = '88888888-8888-4888-8888-888888888888';
    const response = await handlers.business(request({ ...company, owner_id: other, status: 'approved' }, id));
    expect(response.status).toBe(201);
    expect((await response.json()).data).toMatchObject({ id, owner_id: owner, status: 'pending' });
    expect(await inspectWriteAttempt(pool, id, owner)).toBe('committed');
    expect(await inspectWriteAttempt(pool, id, other)).toBe('not-found');
    const replay = await handlers.business(request(company, id)); expect(replay.status).toBe(201);
    expect((await replay.json()).data.id).toBe(id);
  });
  it('keeps two concurrent TLS sessions isolated and clears identity on reuse and rollback', async () => {
    const seen = await Promise.all([owner, other].map(id => withWriterIdentity(pool, id, async client => {
      await client.query('SELECT pg_sleep(0.15)');
      const result = await client.query("SELECT pg_backend_pid() pid,current_user,current_setting('request.jwt.claim.sub') sub") as { rows: { pid: number; current_user: string; sub: string }[] };
      return result.rows[0];
    })));
    expect(new Set(seen.map(x => x.pid)).size).toBe(2);
    expect(seen.map(x => x.sub)).toEqual([owner, other]); expect(seen.every(x => x.current_user === 'directory_app_writer')).toBe(true);
    await expect(withWriterIdentity(pool, owner, async () => { throw new Error('local rollback fixture'); })).rejects.toThrow('local rollback fixture');
    const clients = await Promise.all([pool.connect(), pool.connect()]);
    try { for (const client of clients) {
      const result = await client.query("SELECT current_user,coalesce(current_setting('request.jwt.claim.sub',true),'') sub");
      expect(result.rows[0]).toEqual({ current_user: 'directory_app_runtime.local', sub: '' });
    } } finally { clients.forEach(client => client.release()); }
  });
  it('keeps review duplicate and token rejection contracts over TLS', async () => {
    currentOwner = owner;
    expect((await handlers.review(request({ rating: 5 }), approved)).status).toBe(201);
    expect((await handlers.review(request({ rating: 4 }), approved)).status).toBe(409);
    tokenAccepted = false;
    expect((await handlers.business(request({ ...company, name: 'Rejected token fixture' }))).status).toBe(400);
    tokenAccepted = true;
    await withWriterIdentity(pool, owner, async client => {
      const perms = await client.query("SELECT has_table_privilege(current_user,'directory_internal.write_events','UPDATE') upd,has_table_privilege(current_user,'directory_internal.write_events','DELETE') del") as { rows: unknown[] };
      expect(perms.rows[0]).toEqual({ upd: false, del: false });
    });
  });
  it('fails closed during local journal grant loss without creating an application row or using legacy', async () => {
    const admin = new Pool({ host: process.env.DIRECTORY_LOCAL_TLS_CERT_DIR + '/sock', port: 6543, database: 'postgres', user: userInfo().username, max: 1 });
    try {
      await admin.query('REVOKE INSERT ON directory_internal.write_events FROM directory_app_writer');
      const id = '99999999-9999-4999-8999-999999999999';
      const response = await handlers.business(request({ ...company, name: 'Local journal outage' }, id));
      expect(response.status).toBe(500);
      expect((await admin.query('SELECT id FROM public.businesses WHERE id=$1', [id])).rows).toHaveLength(0);
      expect((await admin.query('SELECT record_id FROM directory_internal.write_events WHERE record_id=$1', [id])).rows).toHaveLength(0);
    } finally {
      await admin.query('GRANT INSERT ON directory_internal.write_events TO directory_app_writer');
      await admin.end();
    }
  });
});
