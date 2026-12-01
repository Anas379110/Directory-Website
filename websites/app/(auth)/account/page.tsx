import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '../../../lib/supabase/server';
import SignOutButton from '../../../components/auth/SignOutButton';
import ChangePasswordForm from '../../../components/auth/ChangePasswordForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'حسابي',
  robots: { index: false },
};

type MyBusiness = {
  id: string;
  name: string;
  status: string;
  rejection_reason: string | null;
  created_at: string;
};

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  pending: { label: 'قيد المراجعة', className: 'bg-sand text-ink-soft border border-line' },
  approved: { label: 'معتمدة', className: 'bg-brand/10 text-brand border border-brand/30' },
  rejected: { label: 'مرفوضة', className: 'bg-red-50 text-red-700 border border-red-200' },
};

function StatusBadge({ status }: { status: string }) {
  const s = STATUS_LABELS[status] ?? { label: status, className: 'bg-sand text-ink-soft border border-line' };
  return <span className={`text-xs rounded-full px-3 py-1 whitespace-nowrap ${s.className}`}>{s.label}</span>;
}

export default async function AccountPage() {
  let email: string | null = null;
  let userId: string | null = null;
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    email = user?.email ?? null;
    userId = user?.id ?? null;
  } catch {
    email = null; // بيئة بلا إعداد مصادقة = غير مسجّل
  }

  if (!email || !userId) redirect('/login?next=/account');

  // قراءة فقط: شركات المستخدم نفسه لعرض حالتها — لا كتابة هنا.
  // error = تعذّر التحميل (يظهر تنبيه)، null = لم تُحمّل، غير ذلك القائمة.
  let businesses: MyBusiness[] | null = null;
  let businessesError = false;
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase
      .from('businesses')
      .select('id, name, status, rejection_reason, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false });
    if (error) {
      businessesError = true;
    } else {
      businesses = (data as MyBusiness[] | null) ?? null;
    }
  } catch {
    businessesError = true; // فشل القراءة لا يُسقط الجلسة — يظهر تنبيه بدل الإخفاء
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="bg-white border border-line rounded-2xl p-6">
        <h1 className="font-display text-2xl font-extrabold mb-6">حسابي</h1>
        <p className="mb-6">
          مسجّل الدخول باسم: <span dir="ltr" className="font-medium">{email}</span>
        </p>
        <div className="flex flex-wrap gap-3 mb-6">
          <Link
            href="/register"
            className="bg-gold text-[#3D2F05] font-semibold px-4 py-2 rounded-lg hover:opacity-90 transition"
          >
            سجّل شركة جديدة
          </Link>
          <Link
            href="/"
            className="border border-line px-4 py-2 rounded-lg hover:border-brand hover:text-brand transition"
          >
            تصفّح الدليل
          </Link>
        </div>
        <SignOutButton />
      </div>

      <div className="bg-white border border-line rounded-2xl p-6">
        <h2 className="font-display text-xl font-extrabold mb-4">تغيير كلمة المرور</h2>
        <ChangePasswordForm />
      </div>

      {businessesError && (
        <div className="bg-white border border-line rounded-2xl p-6" role="alert">
          <h2 className="font-display text-xl font-extrabold mb-2">شركاتي</h2>
          <p className="text-ink-soft">تعذّر تحميل قائمة شركاتك حاليًا. حاول تحديث الصفحة بعد قليل.</p>
        </div>
      )}

      {!businessesError && businesses && businesses.length > 0 && (
        <div className="bg-white border border-line rounded-2xl p-6">
          <h2 className="font-display text-xl font-extrabold mb-4">شركاتي ({businesses.length})</h2>
          <ul className="space-y-3">
            {businesses.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 border-b border-line last:border-b-0 pb-3 last:pb-0">
                <div>
                  {b.status === 'approved' ? (
                    <Link href={`/business/${b.id}`} className="font-medium hover:text-brand transition">
                      {b.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{b.name}</span>
                  )}
                  <p className="text-xs text-ink-soft mt-1">
                    {new Intl.DateTimeFormat('ar').format(new Date(b.created_at))}
                  </p>
                  {b.status === 'rejected' && b.rejection_reason && (
                    // نص خام مُهرب افتراضيًا في JSX — سبب الرفض يظهر للمالك فقط هنا
                    <p className="text-xs text-red-700 mt-1">سبب الرفض: {b.rejection_reason}</p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <Link
                    href={`/account/businesses/${b.id}/edit`}
                    className="text-sm font-semibold text-brand underline whitespace-nowrap"
                  >
                    تعديل
                  </Link>
                  <StatusBadge status={b.status} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
