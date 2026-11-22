import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const category = '33333333-3333-4333-8333-333333333333';
const approved = '44444444-4444-4444-8444-444444444444';
const pending = '55555555-5555-4555-8555-555555555555';
let db: PGlite;

async function asUser(sql: string) {
  await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${owner}'; SET request.jwt.claim.role = 'authenticated';`);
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
    INSERT INTO auth.users VALUES ('${owner}'), ('${other}');
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
  `);
  for (const file of ['0001_init.sql', '0002_security_and_performance_fixes.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
    INSERT INTO categories (id, name) VALUES ('${category}', 'Services');
    INSERT INTO businesses (id, owner_id, name, category_id, status) VALUES
      ('${approved}', '${other}', 'Published', '${category}', 'approved'),
      ('${pending}', '${owner}', 'Under review', '${category}', 'pending');
  `);
});
afterAll(async () => { await db?.close(); });

describe.sequential('Moderation INSERT policies, real PostgreSQL engine with simulated Supabase auth claims', () => {
  it('reproduces the original direct-insert approval bypass before applying the proposed migration', async () => {
    await asUser(`INSERT INTO businesses (owner_id, name, category_id, status)
      VALUES ('${owner}', 'Bypass proof', '${category}', 'approved');`);
    await asUser(`INSERT INTO reviews (business_id, user_id, rating, status)
      VALUES ('${approved}', '${owner}', 5, 'approved');`);
    await db.exec("DELETE FROM reviews; DELETE FROM businesses WHERE name = 'Bypass proof';");
  });
  it('applies the proposed policy migration without disabling RLS', async () => {
    await db.exec(await readFile(new URL('../../supabase/migrations/0003_pending_insert_policies.sql', import.meta.url), 'utf8'));
    const result = await db.query<{ relrowsecurity: boolean }>(
      "SELECT relrowsecurity FROM pg_class WHERE relname IN ('businesses', 'reviews', 'categories', 'moderation_log')"
    );
    expect(result.rows).toHaveLength(4);
    expect(result.rows.every(row => row.relrowsecurity)).toBe(true);
  });
  it('rejects directly inserting an approved company', async () => {
    await expect(asUser(`INSERT INTO businesses (owner_id, name, category_id, status)
      VALUES ('${owner}', 'Not moderated', '${category}', 'approved');`)).rejects.toThrow(/row-level security/i);
  });
  it('rejects another owner and forged rejection metadata', async () => {
    await expect(asUser(`INSERT INTO businesses (owner_id, name, category_id)
      VALUES ('${other}', 'Impersonation', '${category}');`)).rejects.toThrow(/row-level security/i);
    await expect(asUser(`INSERT INTO businesses (owner_id, name, category_id, rejection_reason)
      VALUES ('${owner}', 'Forged review', '${category}', 'fake reason');`)).rejects.toThrow(/row-level security/i);
  });
  it('allows the real owner to register a pending company', async () => {
    await asUser(`INSERT INTO businesses (owner_id, name, category_id)
      VALUES ('${owner}', 'Legitimate company', '${category}');`);
  });
  it('demonstrates direct pending INSERT does not require an application Turnstile token', async () => {
    await asUser(`INSERT INTO businesses (owner_id, name, category_id, status)
      VALUES ('${owner}', 'LOCAL direct path proof, no application token', '${category}', 'pending');`);
    const result = await db.query<{ status: string }>(
      "SELECT status FROM businesses WHERE name = 'LOCAL direct path proof, no application token'"
    );
    expect(result.rows).toEqual([{ status: 'pending' }]);
  });
  it('denies changing owner, deleting a business, or reading moderation audit as a member', async () => {
    await expect(asUser(`UPDATE businesses SET owner_id='${other}' WHERE id='${pending}';`)).rejects.toThrow(/row-level security/i);
    await expect(asUser(`DELETE FROM businesses WHERE id='${pending}';`)).rejects.toThrow(/permission denied|row-level security/i);
    const exists = await db.query(`SELECT id FROM businesses WHERE id='${pending}'`);
    expect(exists.rows).toHaveLength(1);
    const audit = await asUser('SELECT * FROM moderation_log;');
    expect(audit[0].rows).toHaveLength(0);
  });
  it('rejects directly inserting an approved review', async () => {
    await expect(asUser(`INSERT INTO reviews (business_id, user_id, rating, status)
      VALUES ('${approved}', '${owner}', 5, 'approved');`)).rejects.toThrow(/row-level security/i);
  });
  it('rejects reviewing an unpublished company, including the reviewers own company', async () => {
    await expect(asUser(`INSERT INTO reviews (business_id, user_id, rating)
      VALUES ('${pending}', '${owner}', 5);`)).rejects.toThrow(/row-level security/i);
  });
  it('rejects impersonating a different reviewer', async () => {
    await expect(asUser(`INSERT INTO reviews (business_id, user_id, rating)
      VALUES ('${approved}', '${other}', 5);`)).rejects.toThrow(/row-level security/i);
  });
  it('allows a pending review for a published company and preserves the unique-review constraint', async () => {
    await asUser(`INSERT INTO reviews (business_id, user_id, rating)
      VALUES ('${approved}', '${owner}', 4);`);
    await expect(asUser(`INSERT INTO reviews (business_id, user_id, rating)
      VALUES ('${approved}', '${owner}', 4);`)).rejects.toThrow(/unique constraint/i);
  });
  it('retains existing protection against promoting an owned company via UPDATE', async () => {
    await asUser(`UPDATE businesses SET status='approved' WHERE id='${pending}';`);
    const result = await db.query<{ status: string }>(`SELECT status FROM businesses WHERE id='${pending}'`);
    expect(result.rows[0].status).toBe('pending');
  });
  it('denies anonymous INSERT and hides pending companies/reviews from anonymous readers', async () => {
    await db.exec("SET ROLE anon; SET request.jwt.claim.sub = ''; SET request.jwt.claim.role = 'anon';");
    try {
      const businesses = await db.query<{ status: string }>('SELECT status FROM businesses');
      expect(businesses.rows.every(row => row.status === 'approved')).toBe(true);
      const reviews = await db.query('SELECT * FROM reviews');
      expect(reviews.rows).toHaveLength(0);
      await expect(db.exec(`INSERT INTO businesses (owner_id, name, category_id)
        VALUES ('${owner}', 'Anonymous', '${category}');`)).rejects.toThrow(/permission denied|row-level security/i);
    } finally { await db.exec('RESET ROLE'); }
  });
});
