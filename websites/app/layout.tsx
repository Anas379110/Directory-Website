import type { Metadata } from 'next';
import Link from 'next/link';
import MobileNav from '../components/MobileNav';
import './globals.css';

export const metadata: Metadata = {
  title: 'Directory — دليل خدمات ومعلومات',
  description: 'دليل شركات وخدمات قانونية وعقارية وتعليمية',
  metadataBase: new URL('https://directory.anasnet.com'),
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'ar_AR',
    url: '/',
    title: 'Directory — دليل خدمات ومعلومات',
    description: 'دليل شركات وخدمات قانونية وعقارية وتعليمية',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body className="font-arabic bg-neutral-50 text-neutral-900 min-h-screen flex flex-col">
        <header className="bg-brand text-white">
          <nav className="max-w-5xl mx-auto flex items-center justify-between py-3">
            <div className="flex items-center">
              <MobileNav />
              <Link href="/" className="ml-2 text-xl font-bold">Directory</Link>
            </div>
            <div className="hidden md:block">
              <Link href="/register" className="text-sm bg-white/10 px-3 py-1.5 rounded">
                سجّل شركتك
              </Link>
            </div>
          </nav>
        </header>
        <main className="flex-1 max-w-5xl mx-auto px-4 py-8 w-full">{children}</main>
        <footer className="bg-brand-dark text-white text-sm">
          <div className="max-w-5xl mx-auto px-4 py-6 flex flex-wrap gap-4 justify-between">
            <p>© {new Date().getFullYear()} Directory — anasnet.com</p>
            <div className="flex gap-4">
              <Link href="/about">من نحن</Link>
              <Link href="/contact">اتصل بنا</Link>
              <Link href="/privacy">سياسة الخصوصية</Link>
              <Link href="/terms">شروط الاستخدام</Link>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
