# Directory scaffold (Track B)

هذا المجلد يحتوي Scaffold أولي لتطبيق Directory باستخدام:

- Next.js (App Router)
- TypeScript strict
- ESLint + Prettier
- Vitest (اختبار أساسي للصفحات المطلوبة)

## ملاحظات النطاق

- لا يوجد تنفيذ لمصادقة Supabase بعد.
- لا يوجد أي عمليات كتابة قاعدة بيانات أو Migrations.
- لا توجد تكاملات خارجية أو نشر إنتاجي في هذه المرحلة.
- المسارات الأساسية المطلوبة متوفرة كبنية واجهات أولية RTL.

## أوامر العمل

```bash
npm install
npm run typecheck
npm run lint
npm run build
npm test
```

## توافق Cloudflare

تم تجهيز الاعتماد `@opennextjs/cloudflare` وسكربت `build:cf` لتجهيز مسار Cloudflare
المعتمد لاحقًا دون تفعيل نشر فعلي الآن.
