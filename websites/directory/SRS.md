# SRS.md — Directory (دليل خدمات ومعلومات) — Track B

## Functional Requirements
- FR1: تسجيل شركة/خدمة → حالة pending.
- FR2: تصنيفات هرمية: شركات ومصانع، خدمات قانونية/استشارية، عقاري، تعليمي.
- FR3: تقييمات من مستخدمين مسجّلين فقط.
- FR4: لوحة Admin لمراجعة/موافقة/رفض.
- FR5: بحث + فلترة حسب تصنيف/موقع.
- FR6: صفحة عامة للشركة (بعد approved فقط).
- FR7: حماية نموذج التسجيل بـ Cloudflare Turnstile (مؤكَّد).

## Non-Functional Requirements
- RLS إلزامية على كل جدول — لا استثناء.
- Validation خادمي (Zod) لكل مدخل، لا اكتفاء بتحقق الواجهة.
- Rate Limiting على نقاط الكتابة (Cloudflare كحد أدنى).
- Audit: كل تغيير حالة يُسجَّل بمن/متى.

## User Stories
US1: كصاحب شركة، أريد تسجيل شركتي، حتى يجدني عملاء. AC: Turnstile + تأكيد "قيد المراجعة" + لا ظهور قبل الموافقة.
US2: كمغترب، أريد تقييم محامٍ، حتى أفيد غيري. AC: يتطلب تسجيل دخول، تقييم واحد لكل شركة، يدخل pending.
US3: كـAdmin، أريد مراجعة طابور التسجيلات، حتى أمنع محتوى مخالف.

## API (مسودة)
POST /api/businesses | GET /api/businesses | GET /api/businesses/:id | POST /api/businesses/:id/reviews | GET /api/admin/queue | PATCH /api/admin/queue/:id
