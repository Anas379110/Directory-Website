import Link from 'next/link';

export const metadata = {
  title: 'من نحن — كيف يعمل دليل الشركات',
  description: 'دليل الشركات منصة عربية تجمع الشركات في مكان واحد: تعرّف على آلية التسجيل والمراجعة والتقييمات.',
};

export default function AboutPage() {
  return (
    <article className="space-y-8 max-w-2xl">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-extrabold">كيف يعمل دليل الشركات؟</h1>
        <p className="text-ink-soft leading-relaxed">
          دليل الشركات منصة عربية تجمع الشركات والخدمات في مكان واحد، لتسهّل على العملاء العثور على الجهة
          المناسبة وقراءة تجارب غيرهم، ولتمنح أصحاب الشركات حضورًا منظمًا على الإنترنت.
        </p>
      </header>

      <section className="bg-white border border-line rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-xl font-bold">للعملاء والزوار</h2>
        <ul className="list-disc pr-5 space-y-2 text-ink-soft leading-relaxed">
          <li>تصفّح الشركات حسب التصنيف، أو ابحث بالاسم والوصف مع تصفية حسب المدينة والدولة.</li>
          <li>اطّلع على بيانات كل شركة ووصفها وتصنيفها قبل التواصل معها.</li>
          <li>اقرأ تقييمات العملاء المعتمدة ومتوسط الدرجات المحسوب منها.</li>
        </ul>
      </section>

      <section className="bg-white border border-line rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-xl font-bold">لأصحاب الشركات</h2>
        <ul className="list-disc pr-5 space-y-2 text-ink-soft leading-relaxed">
          <li>التسجيل مجاني: أنشئ حسابك وأرسل بيانات شركتك خلال دقائق.</li>
          <li>يراجع فريق الدليل كل طلب قبل النشر، فيصلك قرار الاعتماد أو الملاحظات.</li>
          <li>بعد الاعتماد تظهر شركتك في نتائج البحث والتصنيفات، وتبدأ باستقبال التقييمات.</li>
        </ul>
      </section>

      <section className="bg-white border border-line rounded-2xl p-5 space-y-3">
        <h2 className="font-display text-xl font-bold">الجودة والمراجعة</h2>
        <p className="text-ink-soft leading-relaxed">
          لا تُنشر أي شركة قبل مراجعة طلبها من إدارة الدليل، وتُعرض التقييمات بعد اعتمادها، للحفاظ على
          موثوقية المحتوى. إذا وجدت خطأ في بيانات شركة أو محتوى مخالفًا، راسلنا عبر صفحة{' '}
          <Link href="/contact" className="text-brand underline">اتصل بنا</Link>.
        </p>
      </section>

      <div className="rounded-2xl bg-gradient-to-br from-brand to-brand-dark text-white px-6 py-8 text-center space-y-4">
        <h2 className="font-display text-2xl font-bold">هل لديك شركة؟</h2>
        <p className="text-[#D8E8E5]">سجّلها الآن مجانًا واجعلها في متناول الباحثين عن خدماتك.</p>
        <Link href="/register" className="inline-block bg-gold text-[#3D2F05] font-bold text-sm px-5 py-2.5 rounded-lg">
          سجّل شركتك مجانًا
        </Link>
      </div>
    </article>
  );
}
