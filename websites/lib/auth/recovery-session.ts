/**
 * سياق جلسة الاسترداد: رابط إعادة تعيين كلمة المرور يُنتج جلسة تحمل
 * amr method = "recovery" في رمز الوصول (توثيق Supabase: JWT fields).
 * نتطلب هذا السياق قبل تعيين كلمة مرور جديدة حتى لا يتحول مسار الاسترداد
 * إلى مسار تغيير كلمة مرور عام يقبل أي جلسة (دخول عادي أو تأكيد تسجيل).
 * القراءة هنا فك ترميز محلي فقط؛ صحة الجلسة نفسها يؤكدها getUser لدى المزود.
 */
export function hasRecoveryMethod(accessToken: string): boolean {
  const parts = accessToken.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const amr = (payload as { amr?: unknown }).amr;
    return (
      Array.isArray(amr) &&
      amr.some(
        entry =>
          !!entry &&
          typeof entry === 'object' &&
          (entry as { method?: unknown }).method === 'recovery'
      )
    );
  } catch {
    return false;
  }
}
