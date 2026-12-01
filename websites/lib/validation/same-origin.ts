import { NextRequest } from 'next/server';
import { readSiteConfig } from '../site-config';

/**
 * حارس المصدر المعادي لنقاط POST المعتمدة على كوكي الجلسة:
 * يقبل فقط Origin المطابق للأصل المهيأ الموثوق (readSiteConfig)، ولا يثق
 * بترويسة Host أو أي ترويسة ممررة أخرى. غياب Origin مسموح لعملاء غير
 * المتصفحات؛ المتصفحات ترسله دائمًا مع POST فتُرفض الأصول المعادية.
 */
export function hasTrustedRequestOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const configured = readSiteConfig().origin;
  if (!configured) return false;
  try {
    return new URL(origin).origin === configured;
  } catch {
    return false;
  }
}
