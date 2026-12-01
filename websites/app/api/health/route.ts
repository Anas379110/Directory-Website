import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

/**
 * Read-only liveness endpoint for platform monitoring. Coarse status only:
 * no connection strings, env names, error messages, or internal details.
 */
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  let db: 'up' | 'down' | 'unconfigured';
  if (!supabaseUrl || !supabaseAnonKey) {
    db = 'unconfigured';
  } else {
    try {
      const supabase = createClient(supabaseUrl, supabaseAnonKey);
      const { error } = await supabase.from('categories').select('id', { count: 'exact', head: true });
      db = error ? 'down' : 'up';
    } catch {
      db = 'down';
    }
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
