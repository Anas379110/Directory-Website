'use client';

import { useState } from 'react';
import Link from 'next/link';

import AuthChallenge from './AuthChallenge';

export default function ResetRequestForm() {
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const challengeRequired = process.env.NEXT_PUBLIC_AUTH_CAPTCHA === 'true';
  const [captchaToken, setCaptchaToken] = useState('');
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'sent'>('idle');

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (challengeRequired && !captchaToken) { setErrorMsg('أكمل التحقق الأمني أولًا'); return; }
    setStatus('submitting');
    setErrorMsg(null);

    const form = new FormData(e.currentTarget);
    const email = String(form.get('email') ?? '').trim();

    try {
      const res = await fetch('/api/auth/reset-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, ...(challengeRequired ? { captchaToken } : {}) }),
      });
      if (res.status === 429) {
        setStatus('idle');
        setErrorMsg('محاولات كثيرة، انتظر قليلًا ثم أعد المحاولة');
        return;
      }
      if (res.status === 400) {
        setStatus('idle');
        setErrorMsg(challengeRequired ? 'تأكد من البريد وأكمل التحقق الأمني' : 'تأكد من البريد الإلكتروني');
        return;
      }
      if (!res.ok) {
        setStatus('idle');
        setErrorMsg('تعذر إرسال الرابط، حاول لاحقًا');
        return;
      }
      setStatus('sent');
    } catch {
      setStatus('idle');
      setErrorMsg('المصادقة غير مهيأة في هذه البيئة حاليًا');
    } finally {
      if (challengeRequired) { setCaptchaToken(''); setGeneration(value => value + 1); }
    }
  }

  if (status === 'sent') {
    return (
      <div role="status" aria-live="polite" aria-atomic="true" className="space-y-4">
        <p className="bg-green-50 border border-green-200 text-green-800 rounded p-4">
          إذا كان هذا البريد مسجلًا لدينا، أرسلنا إليه رابطًا لتعيين كلمة مرور جديدة. تحقق من بريدك الوارد.
        </p>
        <Link href="/login" className="block text-sm font-semibold text-brand underline">
          العودة إلى تسجيل الدخول
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="email" className="block text-sm font-medium mb-1">البريد الإلكتروني</label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          className="w-full border border-line rounded-lg px-3 py-2 bg-white"
        />
      </div>

      {challengeRequired && <AuthChallenge onToken={setCaptchaToken} generation={generation} />}

      {errorMsg && (
        <p className="text-red-600 text-sm" role="alert" aria-live="polite" aria-atomic="true">
          {errorMsg}
        </p>
      )}

      <button
        type="submit"
        disabled={status === 'submitting' || (challengeRequired && !captchaToken)}
        className="w-full bg-brand text-white font-semibold px-4 py-2.5 rounded-lg disabled:opacity-50"
      >
        {status === 'submitting' ? 'جارٍ الإرسال...' : 'إرسال رابط الاستعادة'}
      </button>

      <Link href="/login" className="block text-sm font-semibold text-brand underline">
        تذكرت كلمة المرور؟ سجّل الدخول
      </Link>
    </form>
  );
}
