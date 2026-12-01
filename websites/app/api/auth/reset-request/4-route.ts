import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '../../../../lib/validation/read-json';
import { hasTrustedRequestOrigin } from '../../../../lib/validation/same-origin';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../../lib/rate-limit';
import { readSiteConfig } from '../../../../lib/site-config';

export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  email: z.string().trim().email(),
  captchaToken: z.string().min(1).max(4096).optional(),
});

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

/**
 * طلب رابط إعادة تعيين كلمة المرور.
 * - وجهة الرابط تُشتق من الأصل المهيأ الموثوق (readSiteConfig) لا من ترويسات
 *   الطلب، فلا يمكن تسميم رابط الاسترداد عبر Host معادٍ.
 * - الرد الناجح واحد دائمًا سواء وُجد الحساب أم لا (مكافحة تعداد الحسابات).
 */
export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'auth:password-reset', RATE_LIMIT_RULES.passwordReset);
  if (limited) return limited;

  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مصدر الطلب غير موثوق' }, { status: 403, headers: NO_STORE });
  }

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = requestSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: 'بيانات غير صالحة' }, { status: 400, headers: NO_STORE });
  }

  if (process.env.DIRECTORY_AUTH_CAPTCHA === 'true' && !parsed.data.captchaToken) {
    return NextResponse.json({ error: 'أكمل التحقق الأمني' }, { status: 400, headers: NO_STORE });
  }

  const origin = readSiteConfig().origin;
  if (!origin) {
    return NextResponse.json({ error: 'المصادقة غير مهيأة في هذه البيئة حاليًا' }, { status: 500, headers: NO_STORE });
  }

  try {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
      redirectTo: `${origin}/reset-password/confirm`,
      ...(parsed.data.captchaToken ? { captchaToken: parsed.data.captchaToken } : {}),
    });
    if (error) {
      return NextResponse.json({ error: 'تعذر إرسال الرابط، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: 'تعذر إرسال الرابط، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
  }
}
