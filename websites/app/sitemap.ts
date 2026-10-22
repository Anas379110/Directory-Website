import type { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = 'https://directory.anasnet.com';
  return ['/', '/about', '/contact', '/privacy', '/terms', '/register'].map((path) => ({
    url: new URL(path, baseUrl).toString(),
    lastModified: new Date(),
  }));
}
