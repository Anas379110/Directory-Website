import { createServerSupabaseClient } from '../lib/supabase/server';
import { categoryWithChildrenIds, orderCategoriesForSelect, type CategoryRow } from '../lib/categories';
import { escapeTerm, parseBusinessFilters } from '../lib/search-filters';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

type BizRow = {
  id: string;
  name: string;
  description: string | null;
  city: string | null;
  country: string | null;
  categories: { name: string } | null;
};

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const filters = parseBusinessFilters((key) => {
    const v = sp[key];
    return Array.isArray(v) ? v[0] : v;
  });
  const { q, category, city, country, invalidCategory } = filters;
  const filtering = Boolean(q || category || city || country);

  let businesses: BizRow[] | null = null;
  let categories: CategoryRow[] = [];
  const ratings: Record<string, { sum: number; count: number }> = {};
  // معرّف تصنيف غير صالح: لا استعلام ولا خطأ 500، تعرض حالة “لا نتائج” بأمان
  if (!invalidCategory && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const supabase = await createServerSupabaseClient();
    const catResult = await supabase.from('categories').select('id, name, parent_id');
    categories = (catResult.data as CategoryRow[] | null) ?? [];

    let query = supabase
      .from('businesses')
      .select('id, name, description, city, country, categories(name)')
      .eq('status', 'approved'); // مطابق لـRLS، طبقة أمان مزدوجة
    if (category) {
      // اختيار تصنيف رئيسي يشمل فروعه المباشرة (FR2/FR5)
      query = query.in('category_id', categoryWithChildrenIds(categories, category));
    }
    if (city) query = query.ilike('city', `%${escapeTerm(city)}%`);
    if (country) query = query.ilike('country', `%${escapeTerm(country)}%`);
    if (q) {
      const term = escapeTerm(q);
      if (term) query = query.or(`name.ilike.%${term}%,description.ilike.%${term}%`);
    }
    const result = await query;
    businesses = (result.data as BizRow[] | null) ?? null;

    const ids = (businesses ?? []).map((b) => b.id);
    if (ids.length > 0) {
      // تقييمات معتمدة فقط؛ المتوسط يُحسب من بيانات حقيقية ويُخفى عند غيابها
      const rev = await supabase
        .from('reviews')
        .select('business_id, rating')
        .eq('status', 'approved')
        .in('business_id', ids);
      for (const r of rev.data ?? []) {
        const acc = ratings[r.business_id] ?? { sum: 0, count: 0 };
        acc.sum += r.rating;
        acc.count += 1;
        ratings[r.business_id] = acc;
      }
    }
  }

  const ordered = orderCategoriesForSelect(categories);
  const topCategories = ordered.filter((c) => c.depth === 0);

  return (
    <div>
      <section className="rounded-2xl bg-gradient-to-br from-brand to-brand-dark text-white px-6 py-10 mb-8">
        <h1 className="font-display text-3xl md:text-4xl font-extrabold leading-snug mb-3">دليل الشركات</h1>
        <p className="text-[#D8E8E5] text-base md:text-lg leading-relaxed max-w-xl mb-6">
          تصفّح الشركات المعتمدة بعد المراجعة، واقرأ تقييمات العملاء قبل قرارك.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/register" className="bg-gold text-[#3D2F05] font-bold text-sm px-5 py-2.5 rounded-lg">
            سجّل شركتك مجانًا
          </Link>
          <Link href="/about" className="border border-white/40 text-white font-semibold text-sm px-5 py-2.5 rounded-lg">
            كيف يعمل الدليل؟
          </Link>
        </div>
      </section>

      {/* كيف يعمل الدليل: ثلاث خطوات من التسجيل حتى النشر */}
      <section className="grid gap-4 md:grid-cols-3 mb-8">
        {[
          { step: '١', title: 'سجّل شركتك', text: 'أنشئ حسابك وأرسل بيانات شركتك خلال دقائق.' },
          { step: '٢', title: 'مراجعة الإدارة', text: 'يراجع فريق الدليل كل طلب قبل النشر للحفاظ على الجودة.' },
          { step: '٣', title: 'النشر والتقييمات', text: 'تظهر شركتك للزوار، ويقيّمها العملاء بعد تجربتهم.' },
        ].map((item) => (
          <div key={item.step} className="bg-white border border-line rounded-2xl p-5">
            <span className="w-9 h-9 rounded-lg bg-brand-light text-brand font-display font-extrabold text-lg flex items-center justify-center mb-3">
              {item.step}
            </span>
            <h2 className="font-display font-bold mb-1">{item.title}</h2>
            <p className="text-sm text-ink-soft leading-relaxed">{item.text}</p>
          </div>
        ))}
      </section>

      {topCategories.length > 0 && (
        <section className="mb-8">
          <h2 className="font-display text-xl font-bold mb-3">تصفّح حسب التصنيف</h2>
          <div className="flex flex-wrap gap-2">
            {topCategories.map((c) => (
              <Link
                key={c.id}
                href={`/?category=${c.id}`}
                className="bg-white border border-line rounded-full px-4 py-2 text-sm hover:border-brand hover:text-brand transition"
              >
                {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* FR5 — بحث نصي وتصفية حسب التصنيف والموقع */}
      <form method="GET" action="/" className="bg-white border border-line rounded-2xl p-4 mb-8 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="q" className="block text-sm font-medium mb-1">بحث</label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={q}
            placeholder="اسم الشركة أو الوصف"
            className="w-full border rounded px-3 py-2"
          />
        </div>
        <div>
          <label htmlFor="category" className="block text-sm font-medium mb-1">التصنيف</label>
          <select id="category" name="category" defaultValue={category} className="w-full border rounded px-3 py-2">
            <option value="">كل التصنيفات</option>
            {ordered.map((c) => (
              <option key={c.id} value={c.id}>
                {c.depth > 0 ? `— ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="city" className="block text-sm font-medium mb-1">المدينة</label>
          <input id="city" name="city" defaultValue={city} className="w-full border rounded px-3 py-2" />
        </div>
        <div>
          <label htmlFor="country" className="block text-sm font-medium mb-1">الدولة</label>
          <input id="country" name="country" defaultValue={country} className="w-full border rounded px-3 py-2" />
        </div>
        <div className="md:col-span-2 lg:col-span-4 flex items-center gap-3">
          <button type="submit" className="bg-brand text-white px-4 py-2 rounded">بحث</button>
          {filtering && (
            <Link href="/" className="text-sm text-ink-soft underline">مسح التصفية</Link>
          )}
        </div>
      </form>

      {!businesses || businesses.length === 0 ? (
        filtering ? (
          <p className="text-ink-soft">لا توجد نتائج مطابقة للبحث أو التصفية.</p>
        ) : (
          <div className="bg-white border border-line rounded-2xl p-8 text-center">
            <p className="text-ink-soft mb-4">لا توجد شركات منشورة بعد.</p>
            <Link href="/register" className="inline-block bg-brand text-white font-bold text-sm px-5 py-2.5 rounded-lg">
              سجّل شركتك لتكون الأولى
            </Link>
          </div>
        )
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {businesses.map((b) => {
            const agg = ratings[b.id];
            const avg = agg && agg.count > 0 ? (agg.sum / agg.count).toFixed(1) : null;
            const location = [b.city, b.country].filter(Boolean).join('، ');
            return (
              <Link
                key={b.id}
                href={`/business/${b.id}`}
                className="block border border-line rounded-2xl p-5 bg-white hover:shadow-lg hover:-translate-y-0.5 transition"
              >
                <div className="flex items-center gap-3 mb-3">
                  <span className="w-12 h-12 rounded-xl bg-brand text-white font-display font-extrabold text-xl flex items-center justify-center">
                    {b.name.trim().charAt(0)}
                  </span>
                  <div>
                    <h3 className="font-display text-lg font-bold">{b.name}</h3>
                    {b.categories?.name && <p className="text-sm text-ink-soft">{b.categories.name}</p>}
                    {location && <p className="text-xs text-ink-soft">{location}</p>}
                  </div>
                </div>
                {b.description && <p className="text-sm text-ink-soft leading-relaxed line-clamp-2 mb-3">{b.description}</p>}
                {avg && (
                  <p className="text-sm border-t border-line pt-3">
                    <span className="text-gold">★</span>{' '}
                    <span className="font-display font-bold">{avg}</span>{' '}
                    <span className="text-ink-soft text-xs">({agg.count} {agg.count === 1 ? 'تقييم' : 'تقييمات'})</span>
                  </p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
