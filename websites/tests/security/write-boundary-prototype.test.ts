import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withWriterIdentity, UnknownCommitOutcomeError, type WriterPool } from '../../prototypes/write-boundary/transaction';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const category = '33333333-3333-4333-8333-333333333333';
const business = '44444444-4444-4444-8444-444444444444';
const pending = '55555555-5555-4555-8555-555555555555';
let db: PGlite;
const release = vi.fn();
const pool: WriterPool = { connect: async () => ({
  query: async (sql, params) => db.query(sql, params), release,
}) };
const insertBusiness = (id: string, status = 'pending') => withWriterIdentity(pool, id, conn =>
  conn.query('INSERT INTO businesses (owner_id, name, category_id, status) VALUES ($1,$2,$3,$4) RETURNING owner_id,status',
    [id, 'Local writer proof', category, status]));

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
    INSERT INTO auth.users VALUES ('${owner}', '{}'), ('${other}', '{}');
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  `);
  for (const file of ['0001_init.sql','0002_security_and_performance_fixes.sql','0003_pending_insert_policies.sql',
    '0004_atomic_moderation.sql','0005_minimal_api_grants.sql','0006_moderation_audit_without_returning.sql','0007_review_moderation.sql']) {
    await db.exec(await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
    INSERT INTO categories (id,name) VALUES ('${category}','Local');
    INSERT INTO businesses (id,owner_id,name,category_id,status) VALUES
      ('${business}','${other}','Approved','${category}','approved'),
      ('${pending}','${other}','Hidden','${category}','pending');
  `);
  await db.exec(await readFile(new URL('../../prototypes/write-boundary/local-only.sql', import.meta.url), 'utf8'));
});
afterAll(async () => { await db?.close(); });

async function asRole(role: string, run: () => Promise<unknown>) {
  await db.exec(`SET SESSION AUTHORIZATION ${role};`);
  try { return await run(); }
  finally { await db.exec('RESET SESSION AUTHORIZATION;'); }
}

describe.sequential('LOCAL writer prototype after full migration chain', () => {
  it('retains RLS and gives writer no bypass, superuser or table ownership', async () => {
    const roles = await db.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      "SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname IN ('directory_app_writer','directory_app_runtime')");
    expect(roles.rows).toHaveLength(2);
    expect(roles.rows.every(r => !r.rolsuper && !r.rolbypassrls)).toBe(true);
    const tables = await db.query<{ relrowsecurity: boolean; owner: string }>(
      "SELECT relrowsecurity,pg_get_userbyid(relowner) AS owner FROM pg_class WHERE relname IN ('businesses','reviews')");
    expect(tables.rows.every(r => r.relrowsecurity && !r.owner.startsWith('directory_app_'))).toBe(true);
  });
  it('blocks authenticated direct company and review INSERT and writer impersonation', async () => {
    await asRole('authenticated', async () => {
      await expect(db.query('INSERT INTO businesses (owner_id,name,category_id) VALUES ($1,$2,$3)', [owner,'Direct',category])).rejects.toThrow(/permission denied/i);
      await expect(db.query('INSERT INTO reviews (business_id,user_id,rating) VALUES ($1,$2,4)', [business,owner])).rejects.toThrow(/permission denied/i);
      await expect(db.exec('SET ROLE directory_app_writer')).rejects.toThrow(/permission denied/i);
    });
  });
  it('runtime identity alone has no table access; only checked-out transaction can write', async () => {
    await asRole('directory_app_runtime', async () => {
      await expect(db.query('SELECT * FROM businesses')).rejects.toThrow(/permission denied/i);
      const result = await insertBusiness(owner) as { rows: { owner_id: string; status: string }[] };
      expect(result.rows).toEqual([{ owner_id: owner, status: 'pending' }]);
    });
  });
  it('writer without a transaction-bound identity cannot insert', async () => {
    await asRole('directory_app_writer', async () => {
      await expect(db.query('INSERT INTO businesses(owner_id,name,category_id) VALUES ($1,$2,$3)',
        [owner,'No identity',category])).rejects.toThrow(/row-level security/i);
    });
  });
  it('rejects another owner and preapproved state without persisting a row', async () => {
    await asRole('directory_app_runtime', async () => {
      await expect(insertBusiness(owner, 'approved')).rejects.toThrow(/row-level security/i);
      await expect(withWriterIdentity(pool, owner, conn => conn.query(
        'INSERT INTO businesses (owner_id,name,category_id) VALUES ($1,$2,$3)', [other,'Impersonation',category]))).rejects.toThrow(/row-level security/i);
    });
  });
  it('accepts pending review, rejects duplicate and unpublished target', async () => {
    const review = (id: string) => withWriterIdentity(pool, owner, conn => conn.query(
      'INSERT INTO reviews (business_id,user_id,rating) VALUES ($1,$2,4) RETURNING status', [id,owner]));
    await asRole('directory_app_runtime', async () => {
      expect((await review(business) as {rows: {status: string}[]}).rows).toEqual([{status:'pending'}]);
      await expect(review(business)).rejects.toThrow(/unique constraint/i);
      await expect(review(pending)).rejects.toThrow(/row-level security/i);
    });
  });
  it('clears role and identity on commit, supports sequential reuse for a different owner', async () => {
    await asRole('directory_app_runtime', async () => {
      await insertBusiness(other);
      const state = await db.query<{role: string; sub: string}>("SELECT current_user AS role, current_setting('request.jwt.claim.sub',true) AS sub");
      expect(state.rows[0].role).toBe('directory_app_runtime');
      expect(state.rows[0].sub || '').toBe('');
      await withWriterIdentity(pool, owner, async conn => {
        const rows = await conn.query("SELECT owner_id FROM businesses WHERE status='pending'") as {rows: {owner_id: string}[]};
        expect(rows.rows.every(row => row.owner_id === owner)).toBe(true);
      });
    });
  });
  it('rolls back prior INSERT and clears identity when an operation fails', async () => {
    await asRole('directory_app_runtime', async () => {
      await expect(withWriterIdentity(pool, owner, async conn => {
        await conn.query('INSERT INTO businesses (owner_id,name,category_id) VALUES ($1,$2,$3)', [owner,'Must rollback',category]);
        throw new Error('Local failure');
      })).rejects.toThrow('Local failure');
      const state = await db.query<{sub: string; role: string}>("SELECT current_user AS role, current_setting('request.jwt.claim.sub',true) AS sub");
      expect(state.rows[0].role).toBe('directory_app_runtime');
      expect(state.rows[0].sub || '').toBe('');
      await withWriterIdentity(pool, owner, async conn => {
        const result = await conn.query("SELECT id FROM businesses WHERE name='Must rollback'") as { rows: unknown[] };
        expect(result.rows).toHaveLength(0);
      });
    });
  });
  it('writer cannot moderate, delete or read audit/auth tables', async () => {
    await asRole('directory_app_runtime', async () => {
      for (const sql of ["UPDATE businesses SET status='approved'", 'DELETE FROM businesses',
        'SELECT * FROM moderation_log', 'SELECT * FROM auth.users',
        `SELECT moderate_business_atomic('${business}','${owner}','approved',NULL)`]) {
        await expect(withWriterIdentity(pool, owner, conn => conn.query(sql))).rejects.toThrow(/permission denied/i);
      }
    });
  });
});

describe('Pool adapter failures, mocked connection', () => {
  it('rejects malformed identity before acquiring any connection', async () => {
    const connect = vi.fn();
    await expect(withWriterIdentity({connect}, 'invalid', async () => null)).rejects.toThrow('Invalid verified');
    expect(connect).not.toHaveBeenCalled();
  });
  it('keeps overlapping operations on different leased connections (mock pool only)', async () => {
    let connected = 0;
    let unlock!: () => void;
    const bothReady = new Promise<void>(resolve => { unlock = resolve; });
    const identities = new Map<number, string>();
    const released: number[] = [];
    const mockPool: WriterPool = { connect: async () => {
      const id = ++connected;
      return {
        query: async (sql, params) => {
          if (sql.includes('set_config')) {
            identities.set(id, String(params?.[0]));
            if (identities.size === 2) unlock();
          }
          if (sql === 'SELECT test_identity') {
            await bothReady;
            return identities.get(id);
          }
          if (sql === 'COMMIT' || sql === 'ROLLBACK') identities.delete(id);
        },
        release: () => { released.push(id); },
      };
    } };
    const results = await Promise.all([owner, other].map(identity =>
      withWriterIdentity(mockPool, identity, conn => conn.query('SELECT test_identity'))));
    expect(results).toEqual([owner,other]);
    expect(connected).toBe(2);
    expect(released).toHaveLength(2);
    expect(identities.size).toBe(0);
  });
  it('classifies lost COMMIT reply as unknown even when subsequent rollback succeeds, without retry', async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      if (sql === 'COMMIT') throw new Error('Reply lost after server may have committed');
    });
    const connect = vi.fn(async () => ({query,release}));
    await expect(withWriterIdentity({connect}, owner, async conn => {
      await conn.query('INSERT proof');
    })).rejects.toBeInstanceOf(UnknownCommitOutcomeError);
    expect(query.mock.calls.filter(([sql]) => sql === 'INSERT proof')).toHaveLength(1);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(expect.objectContaining({message:'Reply lost after server may have committed'}));
  });
  it('discards the connection if rollback fails, preserving the original operation failure', async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => { if (sql==='ROLLBACK') throw new Error('Lost connection'); });
    await expect(withWriterIdentity({connect: async () => ({query,release})}, owner, async () => {
      throw new Error('Original failure');
    })).rejects.toThrow('Original failure');
    expect(release).toHaveBeenCalledWith(expect.objectContaining({message:'Lost connection'}));
  });
  it('uses one leased connection and releases only after commit', async () => {
    const order: string[] = [];
    const connect = vi.fn(async () => ({query: async (sql: string) => {order.push(sql);}, release: () => {order.push('release');}}));
    await withWriterIdentity({connect}, owner, async conn => {await conn.query('SELECT 1');});
    expect(connect).toHaveBeenCalledTimes(1);
    expect(order[0]).toBe('BEGIN');
    expect(order.slice(-2)).toEqual(['COMMIT','release']);
  });
});
