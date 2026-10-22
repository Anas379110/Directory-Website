import { createServerSupabaseClient } from '../lib/supabase/server';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  let businesses: { id: string; name: string; description: string | null }[] | null = null;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const supabase = await createServerSupabaseClient();
    const result = await supabase
      .from('businesses')
      .select('id, name, description')
      .eq('status', 'approved'); // مطابق لـRLS، طبقة أمان مزدوجة
    businesses = result.data;
  }

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">دليل الشركات والخدمات</h1>
      {!businesses || businesses.length === 0 ? (
        <p className="text-neutral-500">لا توجد شركات منشورة بعد.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {businesses.map((b) => (
            <Link
              key={b.id}
              href={`/business/${b.id}`}
              className="block border border-neutral-200 rounded-lg p-4 bg-white hover:shadow-md transition-shadow"
            >
              <h3 className="text-lg font-bold mb-1">{b.name}</h3>
              <p className="text-sm text-neutral-700">{b.description}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
