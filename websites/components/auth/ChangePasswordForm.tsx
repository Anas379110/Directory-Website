'use client';

import { useState } from 'react';

type Stage = 'ready' | 'submitting' | 'done';

/**
 * تغيير كلمة المرور من الحساب: يتطلب كلمة المرور الحالية (إعادة المصادقة
 * تجري في الخادم) والجديدة مرتين. لا كشط ولا تخزين محلي لأي كلمة مرور؛
 * القيم تُرسل مرة واحدة إلى المسار ثم يعاد ضبط الحقول.
 */
export default function ChangePasswordForm() {
  const [stage, setStage] = useState<Stage>('ready');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const currentPassword = String(form.get('current') ?? '');
    const password = String(form.get('password') ?? '');
    const confirm = String(form.get('confirm') ?? '');
    if (password.length < 8) {
      setErrorMsg('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل');
      return;
    }
    if (password !== confirm) {
      setErrorMsg('كلمتا المرور الجديدتان غير متطابقتين');
      return;
    }
    setStage('submitting');
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, password }),
      });
      if (res.ok) {
        formEl.reset();
        setStage('done');
        return;
      }
      setStage('ready');
      if (res.status === 429) {
        setErrorMsg('محاولات كثيرة، انتظر قليلًا ثم أعد المحاولة');
        return;
      }
      // نُظهر رسالة الخادم عند وجودها (كلمة مرور حالية خاطئة، نجاح التحديث
      // مع تعذر إنهاء الجلسات...) بدل رسالة عامة قد تضلل المستخدم
      const body = await res.json().catch(() => null);
      setErrorMsg(typeof body?.error === 'string' ? body.error : 'تعذر تحديث كلمة المرور، حاول لاحقًا');
    } catch {
      setStage('ready');
      setErrorMsg('تعذر تحديث كلمة المرور، تحقق من الاتصال وحاول مجددًا');
    }
  }

  if (stage === 'done') {
    return (
      <div className="space-y-3">
        <p className="bg-brand/10 border border-brand/30 text-brand rounded p-4" role="status">
          حُدّثت كلمة المرور. سُجّلت الخروج من أجهزتك الأخرى حفاظًا على أمان حسابك.
        </p>
        <button
          type="button"
          onClick={() => setStage('ready')}
          className="text-sm font-semibold text-brand underline"
        >
          تغييرها مجددًا
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {errorMsg && (
        <p className="bg-red-50 border border-red-200 text-red-700 rounded p-3 text-sm" role="alert">
          {errorMsg}
        </p>
      )}
      <div>
        <label htmlFor="cp-current" className="block text-sm font-medium mb-1">
          كلمة المرور الحالية
        </label>
        <input
          id="cp-current"
          name="current"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          className="w-full border border-line rounded-lg px-3 py-2 focus:outline-none focus:border-brand"
        />
      </div>
      <div>
        <label htmlFor="cp-new" className="block text-sm font-medium mb-1">
          كلمة المرور الجديدة
        </label>
        <input
          id="cp-new"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          className="w-full border border-line rounded-lg px-3 py-2 focus:outline-none focus:border-brand"
        />
      </div>
      <div>
        <label htmlFor="cp-confirm" className="block text-sm font-medium mb-1">
          تأكيد كلمة المرور الجديدة
        </label>
        <input
          id="cp-confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          className="w-full border border-line rounded-lg px-3 py-2 focus:outline-none focus:border-brand"
        />
      </div>
      <button
        type="submit"
        disabled={stage === 'submitting'}
        className="bg-gold text-[#3D2F05] font-semibold px-4 py-2 rounded-lg hover:opacity-90 transition disabled:opacity-60"
      >
        {stage === 'submitting' ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
      </button>
    </form>
  );
}
