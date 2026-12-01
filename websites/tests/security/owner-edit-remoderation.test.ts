import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// اختبارات migration 0009: تعديل المالك لسجل معتمد يعيده إلى قيد المراجعة.
// محرك PostgreSQL حقيقي (PGlite) مع محاكاة مطالبات مصادقة Supabase كما في
// pending-policies.test.ts.
const owner = '11111111-1111-4111-8111-111111111111';
const category = '33333333-3333-4333-8333-333333333333';
const approved = '44444444-4444-4444-8444-444444444444';
const approvedNoop = '66666666-6666-4666-8666-666666666666';
const pending = '55555555-5555-4555-8555-555555555555';
const rejected = '77777777-7777-4777-8777-777777777777';
let db: PGlite;

async function asOwner(sql: string) {
  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${owner}'; SET request.jwt.claim.role = 'authenticated';`);
  try {
    return await db.exec(sql);
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function asService(sql: string) {
  await db.exec(`SET ROLE service_role; SET request.jwt.claim.sub = ''; SET request.jwt.claim.role = 'service_role';`);
  try {
    return await db.exec(sql);
  } finally {
    await db.exec('RESET ROLE');
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
      $$ SELECT current_setting('request.jwt.claim.role', true) $$;
    INSERT INTO auth.users VALUES ('${owner}');
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
  `);
  for (const file of [
    '0001_init.sql',
    '0002_security_and_performance_fixes.sql',
    '0008_location_and_categories.sql',
    '0009_owner_edit_returns_to_pending.sql',
  ]) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
    GRANT USAGE ON SCHEMA public TO service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
    INSERT INTO categories (id, name) VALUES ('${category}', 'Services');
    INSERT INTO businesses (id, owner_id, name, category_id, status) VALUES
      ('${approved}', '${owner}', 'Approved shop', '${category}', 'approved'),
      ('${approvedNoop}', '${owner}', 'No-change shop', '${category}', 'approved'),
      ('${pending}', '${owner}', 'Pending shop', '${category}', 'pending'),
      ('${rejected}', '${owner}', 'Rejected shop', '${category}', 'rejected');
    UPDATE businesses SET rejection_reason = 'incomplete info' WHERE id = '${rejected}';
  `);
});
afterAll(async () => { await db?.close(); });

describe.sequential('Owner edit re-moderation trigger (migration 0009)', () => {
  it('returns an approved listing to pending when the owner changes a public field', async () => {
    await asOwner(`UPDATE businesses SET description = 'new description' WHERE id = '${approved}';`);
    const result = await db.query<{ status: string; rejection_reason: string | null }>(
      `SELECT status, rejection_reason FROM businesses WHERE id = '${approved}'`
    );
    expect(result.rows).toEqual([{ status: 'pending', rejection_reason: null }]);
  });
  it('keeps an approved listing approved when the update changes nothing', async () => {
    await asOwner(`UPDATE businesses SET city = city WHERE id = '${approvedNoop}';`);
    const result = await db.query<{ status: string }>(
      `SELECT status FROM businesses WHERE id = '${approvedNoop}'`
    );
    expect(result.rows[0].status).toBe('approved');
  });
  it('keeps a pending listing pending when the owner edits it', async () => {
    await asOwner(`UPDATE businesses SET name = 'Pending shop v2' WHERE id = '${pending}';`);
    const result = await db.query<{ status: string }>(
      `SELECT status FROM businesses WHERE id = '${pending}'`
    );
    expect(result.rows[0].status).toBe('pending');
  });
  it('keeps a rejected listing rejected with its rejection reason when the owner edits it', async () => {
    await asOwner(`UPDATE businesses SET name = 'Rejected shop v2' WHERE id = '${rejected}';`);
    const result = await db.query<{ status: string; rejection_reason: string | null }>(
      `SELECT status, rejection_reason FROM businesses WHERE id = '${rejected}'`
    );
    expect(result.rows).toEqual([{ status: 'rejected', rejection_reason: 'incomplete info' }]);
  });
  it('still blocks the owner from setting status directly on any row', async () => {
    await asOwner(`UPDATE businesses SET status = 'approved' WHERE id = '${pending}';`);
    const result = await db.query<{ status: string }>(
      `SELECT status FROM businesses WHERE id = '${pending}'`
    );
    expect(result.rows[0].status).toBe('pending');
    await asOwner(`UPDATE businesses SET status = 'rejected', rejection_reason = 'forged' WHERE id = '${pending}';`);
    const after = await db.query<{ status: string; rejection_reason: string | null }>(
      `SELECT status, rejection_reason FROM businesses WHERE id = '${pending}'`
    );
    expect(after.rows).toEqual([{ status: 'pending', rejection_reason: null }]);
  });
  it('treats a whitespace-only change as a change (documented: no normalization in the trigger)', async () => {
    await asOwner(`UPDATE businesses SET city = 'City ' WHERE id = '${approvedNoop}';`);
    const result = await db.query<{ status: string; city: string | null }>(
      `SELECT status, city FROM businesses WHERE id = '${approvedNoop}'`
    );
    expect(result.rows[0]).toEqual({ status: 'pending', city: 'City ' });
  });
  it('does not affect service_role moderation: approving stays approved, edits are not forced to pending', async () => {
    await asService(`UPDATE businesses SET status = 'approved', rejection_reason = null WHERE id = '${pending}';`);
    const approvedRow = await db.query<{ status: string }>(
      `SELECT status FROM businesses WHERE id = '${pending}'`
    );
    expect(approvedRow.rows[0].status).toBe('approved');
    await asService(`UPDATE businesses SET description = 'admin note edit' WHERE id = '${pending}';`);
    const edited = await db.query<{ status: string }>(
      `SELECT status FROM businesses WHERE id = '${pending}'`
    );
    expect(edited.rows[0].status).toBe('approved');
  });
});
