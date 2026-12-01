import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { readJson } from '../../../../lib/validation/read-json';
import { hasTrustedRequestOrigin } from '../../../../lib/validation/same-origin';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../../lib/rate-limit';
import { hasRecoveryMethod } from '../../../../lib/auth/recovery-session';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  password: z.string().min(8).max(128),
});

/**
 * تغيير كلمة المرور لجلسة عادية (غير استرداد): يتطلب إعادة مصادقة بكلمة
 * المرور الحالية قبل التحديث، حتى لا تكفي جلسة مخطوفة للاستيلاء على الحساب.
 * التحقق يجري بعميل مؤقت بلا تخزين جلسة (signInWithPassword) فلا تمس
 * كوكيز المستخدم شيء. جلسات الاسترداد ممنوعة هنا؛ مسارها update-password
 * يبقى دون أي تغيير. كلمة المرور لا تُسجَّل ولا تظهر في أي استجابة.
 */
export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'auth:change-password', RATE_LIMIT_RULES.passwordReset);
  if (limited) return limited;

  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مصدر الطلب غير موثوق' }, { status: 403, headers: NO_STORE });
  }

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = changePasswordSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'أدخل كلمة المرور الحالية، والجديدة من 8 أحرف على الأقل' },
      { status: 400, headers: NO_STORE }
    );
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user?.email) {
      return NextResponse.json({ error: 'يجب تسجيل الدخول أولًا' }, { status: 401, headers: NO_STORE });
    }
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session && hasRecoveryMethod(sessionData.session.access_token)) {
      return NextResponse.json(
        { error: 'هذا المسار للجلسات العادية؛ أكمل تعيين كلمة المرور من صفحة الاسترداد' },
        { status: 403, headers: NO_STORE }
      );
    }

    // إعادة المصادقة: التحقق من كلمة المرور الحالية بعميل مؤقت لا يحفظ جلسة
    const verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { error: reauthError } = await verifier.auth.signInWithPassword({
      email: userData.user.email,
      password: parsed.data.currentPassword,
    });
    if (reauthError) {
      if (reauthError.status === 400) {
        return NextResponse.json({ error: 'كلمة المرور الحالية غير صحيحة' }, { status: 401, headers: NO_STORE });
      }
      return NextResponse.json({ error: 'تعذر التحقق، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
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
