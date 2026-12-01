import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const PROBE_TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 8000;

type DbStatus = 'up' | 'down' | 'unconfigured';

let cached: { db: DbStatus; at: number } | undefined;

async function probeDb(url: string, key: string): Promise<'up' | 'down'> {
  try {
    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // RLS: categories_select_all allows this anon head-only read.
    const probe = supabase.from('categories').select('id', { count: 'exact', head: true });
    const timeout = new Promise<{ error: { message: string } }>((resolve) =>
      setTimeout(() => resolve({ error: { message: 'timeout' } }), PROBE_TIMEOUT_MS),
    );
    const { error } = await Promise.race([probe, timeout]);
    return error ? 'down' : 'up';
  } catch {
    return 'down';
  }
}

/**
 * Read-only liveness endpoint for platform monitoring. Coarse status only:
 * no connection strings, env names, error messages, or internal details.
 * The probe is time-bounded and its result cached briefly to bound DB load.
 */
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  let db: DbStatus;
  if (!supabaseUrl || !supabaseAnonKey) {
    db = 'unconfigured';
  } else if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    db = cached.db;
  } else {
    db = await probeDb(supabaseUrl, supabaseAnonKey);
    cached = { db, at: Date.now() };
  }

  const sha = process.env.RENDER_GIT_COMMIT?.slice(0, 12) || undefined;
  const ok = db === 'up';
  return Response.json(
    { status: ok ? 'ok' : 'degraded', db, ...(sha ? { sha } : {}) },
    {
      status: ok ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
