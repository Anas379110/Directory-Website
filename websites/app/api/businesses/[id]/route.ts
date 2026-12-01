import { verificationWritePreflight, verificationWriterResponse } from '../../../../lib/db/verification-write-guard';
import { pausedWriteResponse } from '../../../../lib/db/write-maintenance';
import { readJson } from '../../../../lib/validation/read-json';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';
import { businessUpdateSchema } from '../../../../lib/validation/schemas';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../../lib/rate-limit';
import { hasTrustedRequestOrigin } from '../../../../lib/validation/same-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

/**
 * تعديل المالك لسجل شركته. الملكية تُفرض مرتين: شرط owner_id في الاستعلام
 * وسياسة RLS businesses_update_own.
 * نموذج الإشراف (migrations/0001، ومُحدَّث في 0009): تعديل المالك مباح بالتصميم،
 * وTrigger باسم prevent_owner_status_change يمنع دور authenticated من تمرير
 * status/rejection_reason أصلًا (وهما ليسا في المخطط)، ويعيد السجل المعتمد إلى
 * قيد المراجعة عند تغيير أي حقل عام فعليًا. بدون migration 0009 يبقى السلوك
 * السابق (التعديل لا يغيّر الحالة) بلا كسر.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const paused = pausedWriteResponse();
  if (paused) return paused;
  const verification = verificationWritePreflight();
  if (verification) return verification;

  const limited = enforceRateLimit(request, 'businesses:patch', RATE_LIMIT_RULES.businessRegistration);
  if (limited) return limited;

  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مصدر الطلب غير موثوق' }, { status: 403, headers: NO_STORE });
  }

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'معرّف غير صالح' }, { status: 400, headers: NO_STORE });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'يجب تسجيل الدخول أولًا' }, { status: 401, headers: NO_STORE });
  }
  const verificationDenial = verificationWriterResponse(user.id);
  if (verificationDenial) return verificationDenial;

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = businessUpdateSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400, headers: NO_STORE });
  }

  // حقول قابلة للتعديل فقط؛ لا status ولا owner_id من مدخلات العميل إطلاقًا
  const { data, error } = await supabase
    .from('businesses')
    .update({
      name: parsed.data.name,
      description: parsed.data.description,
      category_id: parsed.data.categoryId,
      city: parsed.data.city ?? null,
      country: parsed.data.country ?? null,
    })
    .eq('id', id)
    .eq('owner_id', user.id)
    .select()
    .single();

  if (error) {
    // صفوف صفر (PGRST116) فقط تعني 404 — غير موجود أو غير مملوك بلا تمييز.
    // أخطاء قاعدة البيانات الحقيقية تُرجع 500 صادقة بدل إخفائها كـ404.
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'السجل غير موجود' }, { status: 404, headers: NO_STORE });
    }
    return NextResponse.json({ error: 'تعذر حفظ التعديل، حاول لاحقًا' }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json({ error: 'السجل غير موجود' }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json({ data }, { status: 200, headers: NO_STORE });
}
