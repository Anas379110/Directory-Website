import type { MetadataRoute } from 'next';
import { createClient } from '@supabase/supabase-js';
import { readSiteConfig } from '../lib/site-config';

// تُعاد توليد خريطة الموقع مرة كل ساعة كحد أقصى بدل كل طلب،
// فيبقى lastModified حديثاً بما يكفي لمحركات البحث مع خفض عدد الاستدعاءات.
export const revalidate = 3600;

const STATIC_PATHS = ['/', '/about', '/contact', '/privacy', '/terms', '/register'];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = readSiteConfig();
  if (!site.canIndex || !site.origin) return [];
  const staticRoutes = STATIC_PATHS.map((path) => ({
    url: new URL(path, site.origin).toString(),
    lastModified: new Date(),
  }));

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return staticRoutes;

  try {
    // عميل anon بلا جلسة: صفوف approved فقط حسب سياسات RLS العامة.
    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const { data } = await supabase
      .from('businesses')
      .select('id, updated_at')
      .eq('status', 'approved')
      .order('updated_at', { ascending: false })
      .limit(1000);
    const businessRoutes = (data ?? []).map((b) => ({
      url: new URL(`/business/${b.id}`, site.origin).toString(),
      lastModified: b.updated_at ? new Date(b.updated_at) : new Date(),
    }));
    return [...staticRoutes, ...businessRoutes];
  } catch {
    // خريطة الموقع لا تُسقط الصفحات الثابتة عند تعذّر قاعدة البيانات.
    return staticRoutes;
  }
}
