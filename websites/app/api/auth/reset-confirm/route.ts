import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '../../../../lib/validation/read-json';
import { hasTrustedRequestOrigin } from '../../../../lib/validation/same-origin';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../../lib/rate-limit';
import { hasRecoveryMethod } from '../../../../lib/auth/recovery-session';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const INVALID = { error: 'رابط إعادة التعيين غير صالح أو منتهي الصلاحية' } as const;

/**
 * تبادل رمز PKCE لرابط الاسترداد حصرًا. نجاح التبادل وحده لا يكفي: رموز تأكيد
 * التسجيل وOAuth تنجح أيضًا، لذا نتطلب جلسة بسياق استرداد مثبت
 * (amr method = "recovery" وفق توثيق Supabase JWT fields). أي جلسة أخرى تُغلق
 * فورًا ولا تُقبل لهذا المسار، والرمز المعاد استخدامه أو المنتهي يرفضه المزود.
 */
export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'auth:password-reset-confirm', RATE_LIMIT_RULES.passwordReset);
  if (limited) return limited;

  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مصدر الطلب غير موثوق' }, { status: 403, headers: NO_STORE });
  }

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = z.object({ code: z.string().min(1).max(4096) }).safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(INVALID, { status: 400, headers: NO_STORE });
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(parsed.data.code);
    if (error || !data.session) {
      return NextResponse.json(INVALID, { status: 400, headers: NO_STORE });
    }
    if (!hasRecoveryMethod(data.session.access_token)) {
      // جلسة غير استردادية (تأكيد تسجيل أو OAuth مثلًا) تُغلق فورًا
      await supabase.auth.signOut({ scope: 'local' });
      return NextResponse.json(INVALID, { status: 403, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: 'تعذر التحقق من الرابط، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
  }
}
