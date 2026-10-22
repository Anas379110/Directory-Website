import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

const primaryLinks = [
  { href: "/", label: "الرئيسية" },
  { href: "/auth/sign-in", label: "تسجيل الدخول" },
  { href: "/auth/register", label: "إنشاء حساب" },
  { href: "/dashboard", label: "لوحة التحكم" },
  { href: "/admin", label: "الإدارة" }
] as const;

const legalLinks = [
  { href: "/about", label: "من نحن" },
  { href: "/contact", label: "اتصل بنا" },
  { href: "/privacy", label: "سياسة الخصوصية" },
  { href: "/terms", label: "شروط الاستخدام" }
] as const;

export const metadata: Metadata = {
  title: "Directory | دليل الخدمات",
  description: "هيكل أولي لتطبيق دليل الخدمات والمعلومات بالعربية."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <a className="skip-link" href="#main-content">
          تخطِ إلى المحتوى الرئيسي
        </a>
        <div className="shell">
          <header className="header">
            <div className="header-inner">
              <strong>Directory</strong>
              <nav aria-label="التنقل الرئيسي" className="header-nav">
                <ul>
                  {primaryLinks.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href}>{link.label}</Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </header>
          <main className="main" id="main-content">
            {children}
          </main>
          <footer className="footer">
            <div className="footer-inner">
              <nav aria-label="روابط قانونية">
                <ul>
                  {legalLinks.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href}>{link.label}</Link>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
