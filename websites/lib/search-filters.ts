// أدوات بحث وتصفية FR5 مشتركة بين الصفحة الرئيسية وواجهة API

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** تنقية مدخلات البحث من رموز صيغة PostgREST قبل تمريرها (القيمة تُعامل كنص عادي) */
export function escapeTerm(v: string): string {
  return v.replace(/[%_,()"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

export type BusinessFilters = {
  q: string;
  category: string;
  city: string;
  country: string;
  invalidCategory: boolean;
};

function first(v: string | null | undefined): string {
  return (v ?? '').trim();
}

/**
 * يقرأ معاملات التصفية ويتحقق من معرّف التصنيف.
 * معرّف غير صالح يُعلَّم بـ invalidCategory بدل إسقاط الاستعلام بخطأ 500.
 */
export function parseBusinessFilters(get: (key: string) => string | null | undefined): BusinessFilters {
  const category = first(get('category'));
  return {
    q: first(get('q')),
    category,
    city: first(get('city')),
    country: first(get('country')),
    invalidCategory: category !== '' && !isUuid(category),
  };
}
