import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createServerSupabaseClient } from '../../../../../../lib/supabase/server';
import EditBusinessForm, { type EditableBusiness } from '../../../../../../components/EditBusinessForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'تعديل الشركة',
  robots: { index: false },
};

export default async function EditBusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let userId: string | null = null;
  let business: EditableBusiness | null = null;
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    userId = user?.id ?? null;
    if (userId && z.string().uuid().safeParse(id).success) {
      // قراءة مالك فقط: سياسة RLS تسمح بقراءة المعتمد للجميع، لذا نقيّد بالمالك صراحة
      const { data } = await supabase
        .from('businesses')
        .select('id, name, description, category_id, city, country, status')
        .eq('id', id)
        .eq('owner_id', userId)
        .single();
      business = (data as EditableBusiness | null) ?? null;
    }
  } catch {
    userId = null; // بيئة بلا إعداد مصادقة = غير مسجّل
  }

  if (!userId) redirect('/login?next=/account');

  return (
    <div className="max-w-2xl mx-auto bg-white border border-line rounded-2xl p-6">
      <h1 className="font-display text-2xl font-extrabold mb-6">تعديل الشركة</h1>
      {business ? (
        <EditBusinessForm business={business} />
      ) : (
        <div className="space-y-4">
          <p className="bg-red-50 border border-red-200 text-red-700 rounded p-4" role="alert">
            السجل غير موجود.
          </p>
          <Link href="/account" className="block text-sm font-semibold text-brand underline">
            العودة إلى حسابي
          </Link>
        </div>
      )}
    </div>
  );
}
