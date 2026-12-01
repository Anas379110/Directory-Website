// بناء بيانات JSON-LD لصفحة شركة من الحقول العامة المعروضة أصلًا على الصفحة
// (الاسم، الوصف، المدينة/البلد، متوسط التقييمات المعتمدة وعددها).
// لا يُضمَّن أي حقل داخلي (owner_id، الحالة، سبب الرفض، ...).

export interface BusinessJsonLdInput {
  id: string;
  name: string;
  description?: string | null;
  city?: string | null;
  country?: string | null;
  ratingAvg?: number | null;
  ratingCount?: number;
  origin?: string | null;
}

export function buildBusinessJsonLd(input: BusinessJsonLdInput): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: input.name,
  };
  if (input.description && input.description.trim()) ld.description = input.description.trim();
  if (input.origin) ld.url = new URL(`/business/${input.id}`, input.origin).toString();
  if (input.city || input.country) {
    const address: Record<string, string> = { '@type': 'PostalAddress' };
    if (input.city) address.addressLocality = input.city;
    if (input.country) address.addressCountry = input.country;
    ld.address = address;
  }
  const count = input.ratingCount ?? 0;
  if (count > 0 && typeof input.ratingAvg === 'number') {
    ld.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: input.ratingAvg,
      reviewCount: count,
    };
  }
  return ld;
}

// يُخرج JSON آمناً داخل وسم <script>. استبدال '<' يمنع كسر الوسم بإدخال
// مثل ‎</script>‎ في محتوى المستخدم، و'>' و'&' تُهرَّب بالمثل لئلا تُفسَّر
// كوسوم أو كيانات HTML. الأسطر U+2028/U+2029 صالحة في JSON لكنها كانت
// تُنهي السلاسل في JavaScript القديم، فتُهرَّب أيضاً توحيداً للسلوك.
// تُستخدم مع dangerouslySetInnerHTML.
export function jsonLdScript(ld: unknown): string {
  return JSON.stringify(ld)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
