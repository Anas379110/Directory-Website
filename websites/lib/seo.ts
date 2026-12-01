// Shared SEO copy for the site shell and social cards. Single source so the
// title/description in search results and shared links never drift apart.
export const siteName = 'دليل الشركات';

export const siteTitle = 'دليل الشركات — شركات معتمدة وتقييمات عملاء';

export const siteDescription =
  'دليل عربي للشركات والخدمات: تصفّح شركات معتمدة بعد مراجعة الإدارة، وابحث حسب التصنيف والموقع، واقرأ تقييمات العملاء قبل قرارك.';

export const siteTwitterCard = {
  card: 'summary',
  title: siteTitle,
  description: siteDescription,
} as const;
