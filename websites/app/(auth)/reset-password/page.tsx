import type { Metadata } from 'next';
import ResetRequestForm from '../../../components/auth/ResetRequestForm';

export const metadata: Metadata = {
  title: 'استعادة كلمة المرور',
  robots: { index: false },
};

export default function ResetPasswordPage() {
  return (
    <div className="max-w-md mx-auto bg-white border border-line rounded-2xl p-6">
      <h1 className="font-display text-2xl font-extrabold mb-2">استعادة كلمة المرور</h1>
      <p className="text-sm text-ink-soft mb-6">
        أدخل بريدك الإلكتروني وسنرسل إليه رابطًا لتعيين كلمة مرور جديدة.
      </p>
      <ResetRequestForm />
    </div>
  );
}
