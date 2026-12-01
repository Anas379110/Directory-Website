import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '../../../../lib/validation/read-json';
import { hasTrustedRequestOrigin } from '../../../../lib/validation/same-origin';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../../lib/rate-limit';
import { hasRecoveryMethod } from '../../../../lib/auth/recovery-session';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const passwordSchema = z.object({ password: z.string().min(8).max(128) });

/**
 * تعيين كلمة مرور جديدة بعد الاسترداد فقط: يتطلب جلسة صالحة (getUser لدى
 * المزود) بسياق استرداد مثبت، فلا تعمل الجلسات العادية ولا جلسات تأكيد
 * التسجيل هنا. بعد التحديث تُلغى جلسات الأجهزة الأخرى صراحة
 * (signOut scope "others" وفق توثيق Supabase؛ التحديث وحده لا يلغيها)،
 * وتبقى الجلسة الحالية حتى لا يُقطع المستخدم في منتصف التدفق.
 */
export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'auth:password-reset-update', RATE_LIMIT_RULES.passwordReset);
  if (limited) return limited;

  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مصدر الطلب غير موثوق' }, { status: 403, headers: NO_STORE });
  }

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = passwordSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' }, { status: 400, headers: NO_STORE });
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'انتهت صلاحية الجلسة، أعد طلب الرابط' }, { status: 401, headers: NO_STORE });
    }
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session || !hasRecoveryMethod(sessionData.session.access_token)) {
      return NextResponse.json({ error: 'هذا المسار مخصص لاسترداد كلمة المرور فقط' }, { status: 403, headers: NO_STORE });
    }
    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error) {
      return NextResponse.json({ error: 'تعذر تحديث كلمة المرور، حاول لاحقًا' }, { status: 400, headers: NO_STORE });
    }
    // فشل الإلغاء يُبلَّغ بصدق: لا نجاح مزعوم وجلسات الأجهزة الأخرى ما تزال حية
    const { error: revokeError } = await supabase.auth.signOut({ scope: 'others' });
    if (revokeError) {
      return NextResponse.json(
        { error: 'حُدّثت كلمة المرور، لكن تعذر إنهاء الجلسات الأخرى. أعد تسجيل الدخول من أجهزتك الأخرى.' },
        { status: 500, headers: NO_STORE }
      );
    }
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: 'تعذر تحديث كلمة المرور، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
  }
}
