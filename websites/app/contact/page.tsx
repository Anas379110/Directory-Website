import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'اتصل بنا',
  description: 'تواصل مع إدارة دليل الشركات: استفسارات عامة، تصحيح بيانات شركة، الإبلاغ عن محتوى، وطلبات الخصوصية.',
};

const EMAIL = 'homsi434q@gmail.com';

const sections = [
  {
    title: 'استفسار عام',
    text: 'أسئلة عن الدليل أو آلية التسجيل والمراجعة والتقييمات.',
    subject: 'استفسار عام — دليل الشركات',
  },
  {
    title: 'تصحيح بيانات شركة',
    text: 'إذا كانت بيانات شركتك المنشورة تحتاج تحديثًا أو تصحيحًا، أرسل اسم الشركة والبيانات الصحيحة.',
    subject: 'تصحيح بيانات شركة — دليل الشركات',
  },
  {
    title: 'الإبلاغ عن محتوى',
    text: 'للإبلاغ عن محتوى مخالف أو تقييم مسيء، أرفق رابط الصفحة ووصف المشكلة.',
    subject: 'الإبلاغ عن محتوى — دليل الشركات',
  },
  {
    title: 'الخصوصية والبيانات الشخصية',
    text: 'لطلبات الوصول إلى بياناتك الشخصية أو تصحيحها أو حذفها وفق سياسة الخصوصية.',
    subject: 'طلب خصوصية — دليل الشركات',
  },
];

export default function ContactPage() {
  return (
    <article className="space-y-6 max-w-2xl">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-extrabold">اتصل بنا</h1>
        <p className="text-ink-soft leading-relaxed">
          يسعدنا تواصلك. اختر نوع الطلب وراسلنا عبر البريد الإلكتروني، وسيرد فريق الدليل في أقرب وقت ممكن.
        </p>
      </header>

      <div className="grid gap-4">
        {sections.map((s) => (
          <section key={s.title} className="bg-white border border-line rounded-2xl p-5 space-y-2">
            <h2 className="font-display font-bold">{s.title}</h2>
            <p className="text-sm text-ink-soft leading-relaxed">{s.text}</p>
            <a
              href={`mailto:${EMAIL}?subject=${encodeURIComponent(s.subject)}`}
              className="inline-block text-sm text-brand underline"
            >
              {EMAIL}
            </a>
          </section>
        ))}
      </div>

      <p className="text-sm text-ink-soft leading-relaxed">
        قبل المراسلة قد تجد إجابتك في صفحة <Link href="/about" className="text-brand underline">من نحن</Link> أو في{' '}
        <Link href="/privacy" className="text-brand underline">سياسة الخصوصية</Link>.
      </p>
    </article>
  );
}
