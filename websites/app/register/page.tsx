import type { Metadata } from 'next';
import { createServerSupabaseClient } from '../../lib/supabase/server';
import RegistrationForm from '../../components/RegistrationForm';

export const metadata: Metadata = {
  title: 'تسجيل شركة جديدة',
  description: 'سجّل شركتك مجانًا في دليل الشركات. تراجع الإدارة كل طلب قبل النشر، ويصلك القرار بعد المراجعة.',
};

export default async function RegisterPage() {
  const enabled=process.env.DIRECTORY_WRITE_MODE==='restricted';
  const user=enabled?(await (await createServerSupabaseClient()).auth.getUser()).data.user:null;
  return (
    <div className="max-w-2xl">
      <h1 className="font-display text-2xl font-extrabold mb-2">تسجيل شركة جديدة</h1>
      <p className="text-sm text-ink-soft leading-relaxed mb-6">
        التسجيل مجاني. أرسل بيانات شركتك، وتراجع إدارة الدليل كل طلب قبل النشر، ثم يصلك قرار الاعتماد أو الملاحظات.
      </p>
      <RegistrationForm key={user?.id??'visitor'} ownerId={user?.id} enableAttemptResume={enabled} />
    </div>
  );
}
