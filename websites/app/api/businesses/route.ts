import { verificationWritePreflight, verificationWriterResponse } from '../../../lib/db/verification-write-guard';
import { pausedWriteResponse } from '../../../lib/db/write-maintenance';
import { getRestrictedWriteHandlers } from '../../../lib/db/restricted-writes';
import { readJson } from '../../../lib/validation/read-json';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '../../../lib/supabase/server';
import { businessRegistrationSchema } from '../../../lib/validation/schemas';
import { verifyTurnstile } from '../../../lib/turnstile';
import { enforceRateLimit, RATE_LIMIT_RULES } from '../../../lib/rate-limit';
import { escapeTerm, parseBusinessFilters } from '../../../lib/search-filters';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic'; // بيانات حيّة — لا Static Generation

export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const params = request.nextUrl.searchParams;
  const filters = parseBusinessFilters((key) => params.get(key));

  // معرّف تصنيف غير صالح يُرفض بوضوح بدل إسقاط الاستعلام بخطأ 500
  if (filters.invalidCategory) {
    return NextResponse.json({ error: 'معرّف التصنيف غير صالح' }, { status: 400 });
  }

  // RLS تفرض status='approved' تلقائيًا للقراءة العامة — لا حاجة لفلترته يدويًا هنا (طبقة أمان مزدوجة أصلًا)
  let query = supabase.from('businesses').select('*').eq('status', 'approved');
  if (filters.category) {
    // اختيار تصنيف رئيسي يشمل فروعه المباشرة (FR2/FR5)
    const { data: children } = await supabase.from('categories').select('id').eq('parent_id', filters.category);
    const ids = [filters.category, ...(children ?? []).map((c: { id: string }) => c.id)];
    query = query.in('category_id', ids);
  }
  if (filters.city) query = query.ilike('city', `%${escapeTerm(filters.city)}%`);
  if (filters.country) query = query.ilike('country', `%${escapeTerm(filters.country)}%`);
  if (filters.q) {
    const term = escapeTerm(filters.q);
    if (term) query = query.or(`name.ilike.%${term}%,description.ilike.%${term}%`);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: 'تعذر تحميل البيانات' }, { status: 500 });
  return NextResponse.json({ data });
}

export async function POST(request: NextRequest) {
  const paused = pausedWriteResponse();
  if (paused) return paused;
  const verification = verificationWritePreflight();
  if (verification) return verification;
  try {
    const restricted=getRestrictedWriteHandlers();
    if (restricted) return await restricted.business(request);
  } catch {
    // Configuration/driver failures never fall back to the legacy INSERT path.
    return NextResponse.json({error:'تعذر حفظ الطلب'},{status:500});
  }

  // تحديد المعدل قبل أي عمل (مصادقة/قراءة/كتابة) — 429 عند التجاوز
  const limited = enforceRateLimit(request, 'businesses:post', RATE_LIMIT_RULES.businessRegistration);
  if (limited) return limited;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'يجب تسجيل الدخول أولًا' }, { status: 401 });
  }
  const verificationDenial = verificationWriterResponse(user.id);
  if (verificationDenial) return verificationDenial;

  const body = await readJson(request);
  if (!body.success) return body.response;
  const parsed = businessRegistrationSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  // FR7 — التحقق الفعلي من Cloudflare Turnstile عبر Siteverify API قبل أي كتابة
  const turnstileValid = await verifyTurnstile(parsed.data.turnstileToken, process.env.TURNSTILE_SECRET_KEY);
  if (!turnstileValid) {
    return NextResponse.json({ error: 'فشل التحقق الأمني (Turnstile)' }, { status: 400 });
  }

  // status يُفرض 'pending' دائمًا بالخادم — لا يُقرأ من مدخلات العميل إطلاقًا (CLAUDE.md)
  const { data, error } = await supabase
    .from('businesses')
    .insert({
      owner_id: user.id,
      name: parsed.data.name,
      description: parsed.data.description,
      category_id: parsed.data.categoryId,
      city: parsed.data.city ?? null,
      country: parsed.data.country ?? null,
      status: 'pending',
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: 'تعذر حفظ الطلب' }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
