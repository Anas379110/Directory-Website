import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';

const admin = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const business = '33333333-3333-4333-8333-333333333333';
const review = '66666666-6666-4666-8666-666666666666';
const missing = '44444444-4444-4444-8444-444444444444';
const category = '55555555-5555-4555-8555-555555555555';
let db: PGlite;

async function call(actor: string | null = admin, decision: string | null = 'approved', reason: string | null = null, id: string | null = review, role = 'service_role') {
  await db.exec(`SET ROLE ${role}; SET request.jwt.claim.role = '${role}';`);
  try {
    return await db.query<{ result: { status: string } }>(
      'SELECT public.moderate_review_atomic($1::uuid, $2::uuid, $3::text, $4::text) AS result', [id, actor, decision, reason],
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
  // السلسلة الكاملة المُصلَّحة كما هي حية — بلا منح إضافية، للتحقق أن امتيازات 0007 تكفي
  for (const file of [
    '0001_init.sql', '0002_security_and_performance_fixes.sql', '0003_pending_insert_policies.sql',
    '0004_atomic_moderation.sql', '0005_minimal_api_grants.sql', '0006_moderation_audit_without_returning.sql',
    '0007_review_moderation.sql',
  ]) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    INSERT INTO categories (id, name) VALUES ('${category}', 'Test');
    INSERT INTO businesses (id, owner_id, name, category_id, status) VALUES ('${business}', '${member}', 'Approved company', '${category}', 'approved');
  `);
});
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`DELETE FROM moderation_log; DELETE FROM reviews;
    INSERT INTO reviews (id, business_id, user_id, rating, comment) VALUES ('${review}', '${business}', '${member}', 5, 'great');`);
});

async function expectSqlstate(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => { throw new Error(`expected SQLSTATE ${code}, call succeeded`); },
    (e: unknown) => e,
  );
  expect((error as { code?: string }).code).toBe(code);
}

async function state() {
  const r = await db.query<{ status: string }>('SELECT status FROM reviews WHERE id=$1', [review]);
  const logs = await db.query<{ business_id: string; review_id: string | null; admin_id: string; decision: string; reason: string | null }>('SELECT * FROM moderation_log');
  return { status: r.rows[0].status, logs: logs.rows };
}

describe('Atomic review moderation RPC, full repaired migration chain 0001-0007', () => {
  it('documents the direct INSERT path after the full chain, bypassing application anti-abuse checks', async () => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${member}'; SET request.jwt.claim.role = 'authenticated';`);
    try {
      const result = await db.query<{ status: string }>(
        'INSERT INTO businesses (owner_id, name, category_id) VALUES ($1, $2, $3) RETURNING status',
        [member, 'LOCAL direct insertion without application token', category],
      );
      expect(result.rows).toEqual([{ status: 'pending' }]);
    } finally { await db.exec('RESET ROLE'); }
  });
  it('documents direct review INSERT after the full chain without the application rate limiter', async () => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${admin}'; SET request.jwt.claim.role = 'authenticated';`);
    try {
      const result = await db.query<{ status: string }>(
        'INSERT INTO reviews (business_id, user_id, rating) VALUES ($1, $2, 4) RETURNING status',
        [business, admin],
      );
      expect(result.rows).toEqual([{ status: 'pending' }]);
    } finally { await db.exec('RESET ROLE'); }
  });
  it('is invoker-only and pins search_path', async () => {
    const fn = await db.query<{ prosecdef: boolean; proconfig: string[] }>("SELECT prosecdef, proconfig FROM pg_proc WHERE proname='moderate_review_atomic'");
    expect(fn.rows[0].prosecdef).toBe(false);
    expect(fn.rows[0].proconfig?.join(' ')).toContain('search_path=');
  });

  it('grants EXECUTE to service_role only (not anon/authenticated/public)', async () => {
    const acl = await db.query<{ proacl: string[] }>("SELECT proacl FROM pg_proc WHERE proname='moderate_review_atomic'");
    const entries = (acl.rows[0].proacl ?? []).join(',');
    expect(entries).toContain('service_role');
    expect(entries).not.toMatch(/(?:^|[=,{])anon=/);
    expect(entries).not.toMatch(/(?:^|[=,{])authenticated=/);
  });

  it('approve: updates status and writes exactly one audit row with review_id and business_id', async () => {
    await call();
    const s = await state();
    expect(s.status).toBe('approved');
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0].review_id).toBe(review);
    expect(s.logs[0].business_id).toBe(business);
    expect(s.logs[0].admin_id).toBe(admin);
    expect(s.logs[0].decision).toBe('approved');
    expect(s.logs[0].reason).toBeNull();
  });

  it('reject: requires and stores the reason', async () => {
    await call(admin, 'rejected', '  محتوى مخالف  ');
    const s = await state();
    expect(s.status).toBe('rejected');
    expect(s.logs[0].reason).toBe('محتوى مخالف');
  });

  it('reject without reason fails PT400 and changes nothing', async () => {
    await expectSqlstate(call(admin, 'rejected', null), 'PT400');
    const s = await state();
    expect(s.status).toBe('pending');
    expect(s.logs).toHaveLength(0);
  });

  it('invalid decision fails PT400', async () => {
    await expectSqlstate(call(admin, 'maybe', null), 'PT400');
  });

  it('missing review fails PT404', async () => {
    await expectSqlstate(call(admin, 'approved', null, missing), 'PT404');
  });

  it('second decision on moderated review conflicts PT409 and writes no extra audit', async () => {
    await call();
    await expectSqlstate(call(admin, 'rejected', 'سبب مقبول الطول'), 'PT409');
    const s = await state();
    expect(s.status).toBe('approved');
    expect(s.logs).toHaveLength(1);
  });

  it('non-admin actor is forbidden PT403', async () => {
    await expectSqlstate(call(member), 'PT403');
  });

  it('null actor is forbidden PT403', async () => {
    await expectSqlstate(call(null), 'PT403');
  });

  it('authenticated caller is denied at the function ACL before any PT403 guard', async () => {
    await expect(call(admin, 'approved', null, review, 'authenticated')).rejects.toThrow(/permission denied/);
  });

  it('audit insert failure rolls back the status update too (atomicity)', async () => {
    await db.exec(`CREATE FUNCTION public.fail_audit_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit failure'; END; $$;
      CREATE TRIGGER fail_audit BEFORE INSERT ON public.moderation_log FOR EACH ROW EXECUTE FUNCTION public.fail_audit_test();`);
    try {
      await expect(call()).rejects.toThrow(/forced audit failure/);
      const s = await state();
      expect(s.status).toBe('pending');
      expect(s.logs).toHaveLength(0);
    } finally {
      await db.exec('DROP TRIGGER fail_audit ON public.moderation_log; DROP FUNCTION public.fail_audit_test();');
    }
  });

  it('adds review_id column nullable so old business-only audit rows stay valid', async () => {
    const col = await db.query<{ is_nullable: string }>(
      "SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='moderation_log' AND column_name='review_id'",
    );
    expect(col.rows[0].is_nullable).toBe('YES');
    await db.query(
      "INSERT INTO moderation_log (business_id, admin_id, decision) VALUES ($1, $2, 'approved')",
      [business, admin],
    );
    const s = await state();
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0].review_id).toBeNull();
  });
});
