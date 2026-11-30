import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'شروط الاستخدام',
  description: 'شروط استخدام دليل الشركات: الحسابات، تسجيل الشركات، التقييمات، ومراجعة المحتوى قبل النشر.',
};

const sections = [
  {
    title: 'الحسابات',
    items: [
      'يلزم إنشاء حساب لتسجيل شركة أو إضافة تقييم، وأنت مسؤول عن سرية بيانات دخولك.',
      'يجب أن تكون بيانات الحساب صحيحة، ويحق للإدارة إيقاف الحسابات المخالفة.',
    ],
  },
  {
    title: 'تسجيل الشركات',
    items: [
      'التسجيل مجاني، ويجب أن تكون بيانات الشركة المرسلة دقيقة وحديثة.',
      'تُراجَع كل طلبات التسجيل من الإدارة قبل النشر، وقد يُرفض الطلب أو تُطلب تعديلات عليه.',
      'لا يعني النشر مصادقة قانونية على الشركة؛ الدليل منصة عرض للمعلومات كما قدّمها أصحابها.',
    ],
  },
  {
    title: 'التقييمات',
    items: [
      'اكتب تقييمًا صادقًا عن تجربتك الفعلية، وتجنّب الإساءة أو المحتوى غير القانوني.',
      'تُراجَع كل التقييمات قبل ظهورها، ويحق للإدارة رفض أو إزالة ما يخالف هذه الشروط.',
    ],
  },
  {
    title: 'المحتوى والملكية',
    items: [
      'يحتفظ صاحب المحتوى بملكيته، ويمنح الدليل ترخيصًا لعرضه ضمن الموقع.',
      'لا تُدرج في أي حقل معلومات شخصية عن الغير أو محتوى لا يحق لك نشره.',
    ],
  },
  {
    title: 'حدود المسؤولية',
    items: [
      'يُقدَّم الدليل كما هو، ولا يضمن دقة بيانات الشركات أو توفر الخدمة دون انقطاع.',
      'أي تعامل بين الزائر وشركة مدرجة يتم بينهما مباشرة وعلى مسؤوليتهما.',
    ],
  },
];

export default function TermsPage() {
  return (
    <article className="space-y-6 max-w-2xl">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-extrabold">شروط الاستخدام</h1>
        <p className="text-ink-soft leading-relaxed">
          باستخدامك دليل الشركات فأنت توافق على هذه الشروط. قد تُحدَّث من وقت لآخر، ويسري آخر إصدار فور نشره هنا.
        </p>
      </header>

      <div className="space-y-4">
        {sections.map((s) => (
          <section key={s.title} className="bg-white border border-line rounded-2xl p-5 space-y-2">
            <h2 className="font-display font-bold">{s.title}</h2>
            <ul className="list-disc pr-5 space-y-1.5 text-sm text-ink-soft leading-relaxed">
              {s.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <p className="text-sm text-ink-soft leading-relaxed">
        لأي استفسار عن هذه الشروط راسلنا عبر صفحة <a href="/contact" className="text-brand underline">اتصل بنا</a>.
      </p>
    </article>
  );
}
