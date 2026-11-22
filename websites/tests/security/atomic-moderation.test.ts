import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

const admin = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const business = '33333333-3333-4333-8333-333333333333';
const missing = '44444444-4444-4444-8444-444444444444';
const category = '55555555-5555-4555-8555-555555555555';
let db: PGlite;

async function call(actor: string | null = admin, decision: string | null = 'approved', reason: string | null = null, id: string | null = business, role = 'service_role') {
  await db.exec(`SET ROLE ${role}; SET request.jwt.claim.role = '${role}';`);
  try {
    return await db.query<{ result: { status: string } }>(
      'SELECT public.moderate_business_atomic($1::uuid, $2::uuid, $3::text, $4::text) AS result', [id, actor, decision, reason],
    );
  } finally { await db.exec('RESET ROLE'); }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_app_meta_data jsonb NOT NULL DEFAULT '{}');
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
      $$ SELECT current_setting('request.jwt.claim.role', true) $$;
    INSERT INTO auth.users VALUES ('${admin}', '{"role":"admin"}'), ('${member}', '{"role":"user"}');
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT SELECT ON auth.users TO service_role;
  `);
  for (const file of ['0001_init.sql', '0002_security_and_performance_fixes.sql', '0003_pending_insert_policies.sql', '0004_atomic_moderation.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO service_role;
    INSERT INTO categories (id, name) VALUES ('${category}', 'Test');
  `);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`DELETE FROM moderation_log; DELETE FROM businesses;
    INSERT INTO businesses (id, owner_id, name, category_id) VALUES ('${business}', '${member}', 'Pending company', '${category}');`);
});

async function state() {
  const status = await db.query<{ status: string; rejection_reason: string | null }>('SELECT status, rejection_reason FROM businesses WHERE id=$1', [business]);
  const logs = await db.query('SELECT * FROM moderation_log');
  return { ...status.rows[0], logs: logs.rows };
}

describe('Atomic moderation RPC, PostgreSQL engine with simulated Supabase auth schema', () => {
  it('is invoker-only, pins search path, and does not disable RLS', async () => {
    const fn = await db.query<{ prosecdef: boolean; proconfig: string[] }>("SELECT prosecdef, proconfig FROM pg_proc WHERE proname='moderate_business_atomic'");
    expect(fn.rows[0].prosecdef).toBe(false);
    expect(fn.rows[0].proconfig.join(' ')).toContain('search_path=');
    const tables = await db.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname IN ('businesses','reviews','categories','moderation_log')");
    expect(tables.rows).toHaveLength(4);
    expect(tables.rows.every(row => row.relrowsecurity)).toBe(true);
  });
  it.each(['anon', 'authenticated'])('denies EXECUTE to %s even with a real admin actor id', async role => {
    await expect(call(admin, 'approved', null, business, role)).rejects.toThrow(/permission denied/i);
    expect((await state()).status).toBe('pending');
    expect((await state()).logs).toHaveLength(0);
  });
  it.each([null, member, missing])('rejects missing, ordinary or nonexistent actor %s', async actor => {
    await expect(call(actor)).rejects.toThrow(/forbidden/i);
    expect((await state()).status).toBe('pending');
  });
  it('rejects direct invocation outside the service role even by a privileged test connection', async () => {
    await expect(db.query('SELECT public.moderate_business_atomic($1::uuid,$2::uuid,$3::text)', [business, admin, 'approved'])).rejects.toThrow(/forbidden/i);
    expect((await state()).status).toBe('pending');
  });
  it('rejects a revoked admin role independently of the server check', async () => {
    await db.exec(`UPDATE auth.users SET raw_app_meta_data='{}' WHERE id='${admin}'`);
    try { await expect(call()).rejects.toThrow(/forbidden/i); }
    finally { await db.exec(`UPDATE auth.users SET raw_app_meta_data='{"role":"admin"}' WHERE id='${admin}'`); }
  });
  it.each([
    [null, null], ['pending', null], ['rejected', null], ['rejected', '  '], ['rejected', 'ab'], ['approved', 'x'.repeat(501)],
  ])('rejects invalid decision/reason before writes', async (decision, reason) => {
    await expect(call(admin, decision, reason)).rejects.toThrow(/invalid moderation/i);
    expect((await state()).status).toBe('pending');
    expect((await state()).logs).toHaveLength(0);
  });
  it('rejects missing business id', async () => { await expect(call(admin, 'approved', null, null)).rejects.toThrow(/invalid moderation/i); });
  it('reports nonexistent business without a log', async () => {
    await expect(call(admin, 'approved', null, missing)).rejects.toThrow(/not found/i);
    expect((await state()).logs).toHaveLength(0);
  });
  it('approves and persists exactly one correctly attributed audit row', async () => {
    const result = await call();
    expect(result.rows[0].result.status).toBe('approved');
    const saved = await state();
    expect(saved.status).toBe('approved');
    expect(saved.logs).toHaveLength(1);
    expect(saved.logs[0]).toMatchObject({ business_id: business, admin_id: admin, decision: 'approved', reason: null });
  });
  it('rejects with a normalized reason recorded on both rows', async () => {
    await call(admin, 'rejected', '  incomplete details  ');
    const saved = await state();
    expect(saved.status).toBe('rejected');
    expect(saved.rejection_reason).toBe('incomplete details');
    expect(saved.logs[0]).toMatchObject({ decision: 'rejected', reason: 'incomplete details' });
  });
  it('rejects a repeated or opposing decision without another log', async () => {
    await call();
    await expect(call()).rejects.toThrow(/already moderated/i);
    await expect(call(admin, 'rejected', 'reason')).rejects.toThrow(/already moderated/i);
    expect((await state()).status).toBe('approved');
    expect((await state()).logs).toHaveLength(1);
  });
  it('rolls back when an audit trigger silently suppresses the insert', async () => {
    await db.exec(`CREATE FUNCTION public.skip_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
      CREATE TRIGGER skip_audit BEFORE INSERT ON public.moderation_log FOR EACH ROW EXECUTE FUNCTION public.skip_audit_test();`);
    try {
      await expect(call()).rejects.toThrow(/audit record not persisted/i);
      expect((await state()).status).toBe('pending');
      expect((await state()).logs).toHaveLength(0);
    } finally { await db.exec('DROP TRIGGER skip_audit ON public.moderation_log; DROP FUNCTION public.skip_audit_test();'); }
  });
  it('rolls back status and timestamp completely if audit insertion fails', async () => {
    const before = await db.query('SELECT status, rejection_reason, updated_at FROM businesses WHERE id=$1', [business]);
    await db.exec(`CREATE FUNCTION public.fail_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit failure'; END $$;
      CREATE TRIGGER fail_audit BEFORE INSERT ON public.moderation_log FOR EACH ROW EXECUTE FUNCTION public.fail_audit_test();`);
    try {
      await expect(call()).rejects.toThrow(/forced audit failure/i);
      const after = await db.query('SELECT status, rejection_reason, updated_at FROM businesses WHERE id=$1', [business]);
      expect(after.rows).toEqual(before.rows);
      expect((await state()).logs).toHaveLength(0);
    } finally { await db.exec('DROP TRIGGER fail_audit ON public.moderation_log; DROP FUNCTION public.fail_audit_test();'); }
  });
});
