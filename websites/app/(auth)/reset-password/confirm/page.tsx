import type { Metadata } from 'next';
import Link from 'next/link';
import ResetConfirmForm from '../../../../components/auth/ResetConfirmForm';

export const metadata: Metadata = {
  title: 'تعيين كلمة مرور جديدة',
  robots: { index: false },
};

export default async function ResetPasswordConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;

  return (
    <div className="max-w-md mx-auto bg-white border border-line rounded-2xl p-6">
      <h1 className="font-display text-2xl font-extrabold mb-6">تعيين كلمة مرور جديدة</h1>
      {code ? (
        <ResetConfirmForm code={code} />
      ) : (
        <div className="space-y-4">
          <p className="bg-red-50 border border-red-200 text-red-700 rounded p-4" role="alert">
            الرابط غير مكتمل. استخدم الرابط الكامل من رسالة البريد أو اطلب رابطًا جديدًا.
          </p>
          <Link href="/reset-password" className="block text-sm font-semibold text-brand underline">
            طلب رابط جديد
          </Link>
        </div>
      )}
    </div>
  );
}
