'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

type Stage = 'verifying' | 'ready' | 'submitting' | 'done' | 'invalid';

export default function ResetConfirmForm({ code }: { code: string }) {
  const [stage, setStage] = useState<Stage>('verifying');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const verified = useRef(false);

  useEffect(() => {
    if (verified.current) return;
    verified.current = true;
    fetch('/api/auth/reset-confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    })
      .then(response => { setStage(response.ok ? 'ready' : 'invalid'); })
      .catch(() => setStage('invalid'));
  }, [code]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password') ?? '');
    const confirm = String(form.get('confirm') ?? '');
    if (password !== confirm) {
      setErrorMsg('كلمتا المرور غير متطابقتين');
      return;
    }
    setStage('submitting');
    try {
      const res = await fetch('/api/auth/update-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (res.status === 429) {
        setStage('ready');
        setErrorMsg('محاولات كثيرة، انتظر قليلًا ثم أعد المحاولة');
        return;
      }
      if (res.status === 401 || res.status === 403) {
        setStage('invalid');
        return;
      }
      if (!res.ok) {
        setStage('ready');
        // نُظهر رسالة الخادم عند وجودها (مثل نجاح التحديث مع تعذر إنهاء الجلسات)
        // بدل رسالة عامة قد تدفع المستخدم لإعادة المحاولة بلا داعٍ
        const body = await res.json().catch(() => null);
        setErrorMsg(typeof body?.error === 'string' ? body.error : 'تعذر تحديث كلمة المرور، حاول لاحقًا');
        return;
      }
      setStage('done');
    } catch {
      setStage('ready');
      setErrorMsg('تعذر تحديث كلمة المرور، تحقق من الاتصال وحاول مجددًا');
    }
  }

  if (stage === 'verifying') {
    return (
      <p className="text-sm text-ink-soft" role="status" aria-live="polite">
        جارٍ التحقق من الرابط...
      </p>
    );
  }

  if (stage === 'invalid') {
    return (
      <div className="space-y-4">
        <p className="bg-red-50 border border-red-200 text-red-700 rounded p-4" role="alert">
          رابط إعادة التعيين غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا.
        </p>
        <Link href="/reset-password" className="block text-sm font-semibold text-brand underline">
          طلب رابط جديد
        </Link>
      </div>
    );
  }

  if (stage === 'done') {
    return (
      <div role="status" aria-live="polite" aria-atomic="true" className="space-y-4">
        <p className="bg-green-50 border border-green-200 text-green-800 rounded p-4">
          تم تعيين كلمة المرور الجديدة بنجاح.
        </p>
        <Link href="/account" className="block text-sm font-semibold text-brand underline">
          الانتقال إلى حسابي
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="password" className="block text-sm font-medium mb-1">كلمة المرور الجديدة</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          className="w-full border border-line rounded-lg px-3 py-2 bg-white"
        />
      </div>
      <div>
        <label htmlFor="confirm" className="block text-sm font-medium mb-1">تأكيد كلمة المرور</label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          className="w-full border border-line rounded-lg px-3 py-2 bg-white"
        />
      </div>

      {errorMsg && (
        <p className="text-red-600 text-sm" role="alert" aria-live="polite" aria-atomic="true">
          {errorMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={stage === 'submitting'}
        className="w-full bg-brand text-white font-semibold px-4 py-2.5 rounded-lg disabled:opacity-50"
      >
        {stage === 'submitting' ? 'جارٍ الحفظ...' : 'حفظ كلمة المرور الجديدة'}
      </button>
    </form>
  );
}
