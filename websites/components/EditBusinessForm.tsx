'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { businessUpdateSchema } from '../lib/validation/schemas';
import { orderCategoriesForSelect } from '../lib/categories';

export type EditableBusiness = {
  id: string;
  name: string;
  description: string | null;
  category_id: string;
  city: string | null;
  country: string | null;
  status: 'pending' | 'approved' | 'rejected';
};

export default function EditBusinessForm({ business }: { business: EditableBusiness }) {
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // إشعار إعادة المراجعة يُبنى على الحالة الفعلية في استجابة الخادم، لا على
  // افتراض أن الحفظ أعاد السجل للمراجعة (قد لا يتغير شيء، أو migration 0009
  // غير مُطبّقة بعد)
  const [revertedToReview, setRevertedToReview] = useState(false);
  const [categories, setCategories] = useState<{ id: string; name: string; parent_id: string | null }[]>([]);
  // القائمة مُتحكَّم بها: التصنيفات تصل غير متزامنة، وdefaultValue وحدها تفقد
  // القيمة الحالية عند إضافة الخيارات لاحقًا
  const [categoryId, setCategoryId] = useState(business.category_id);
  const [loadingCategories, setLoadingCategories] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/categories')
      .then(resp => (resp.ok ? resp.json() : Promise.reject(new Error('categories'))))
      .then(json => { if (!cancelled) setCategories(json.data); })
      .catch(() => { if (!cancelled) setErrorMsg('تعذر تحميل التصنيفات، أعد تحميل الصفحة'); })
      .finally(() => { if (!cancelled) setLoadingCategories(false); });
    return () => { cancelled = true; };
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (status === 'submitting') return;
    setStatus('submitting');
    setErrorMsg(null);

    const form = new FormData(e.currentTarget);
    const payload = {
      name: String(form.get('name') ?? ''),
      description: String(form.get('description') ?? ''),
      categoryId: String(form.get('categoryId') ?? ''),
      city: String(form.get('city') ?? '') || undefined,
      country: String(form.get('country') ?? '') || undefined,
    };

    // فحص أمامي أولي فقط (UX) — التحقق الحقيقي دائمًا خادمي
    const clientCheck = businessUpdateSchema.safeParse(payload);
    if (!clientCheck.success) {
      setStatus('error');
      setErrorMsg('تحقق من الحقول المطلوبة');
      return;
    }

    try {
      const res = await fetch(`/api/businesses/${business.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        setStatus('error');
        setErrorMsg('انتهت الجلسة، سجّل الدخول مجددًا');
        return;
      }
      if (res.status === 404) {
        setStatus('error');
        setErrorMsg('السجل غير موجود');
        return;
      }
      if (res.status === 429) {
        setStatus('error');
        setErrorMsg('محاولات كثيرة، انتظر قليلًا ثم أعد المحاولة');
        return;
      }
      if (!res.ok) {
        setStatus('error');
        setErrorMsg('تعذر حفظ التعديلات، حاول لاحقًا');
        return;
      }
      try {
        const json = (await res.json()) as { data?: { status?: string } };
        setRevertedToReview(business.status === 'approved' && json?.data?.status === 'pending');
      } catch {
        setRevertedToReview(false);
      }
      setStatus('success');
    } catch {
      setStatus('error');
      setErrorMsg('تعذر حفظ التعديلات، تحقق من الاتصال وحاول مجددًا');
    }
  }

  if (status === 'success') {
    return (
      <div role="status" aria-live="polite" aria-atomic="true" className="space-y-4">
        <p className="bg-green-50 border border-green-200 text-green-800 rounded p-4">
          تم حفظ التعديلات بنجاح.
        </p>
        {revertedToReview && (
          <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded p-4">
            لأن سجلك كان معتمدًا، أُعيد الآن إلى قيد المراجعة وسيظهر للزوار بعد اعتماده من جديد.
          </p>
        )}
        <Link href="/account" className="block text-sm font-semibold text-brand underline">
          العودة إلى حسابي
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="name" className="block text-sm font-medium mb-1">اسم الشركة</label>
        <input
          id="name"
          name="name"
          required
          minLength={2}
          maxLength={120}
          defaultValue={business.name}
          className="w-full border rounded px-3 py-2"
        />
      </div>
      <div>
        <label htmlFor="description" className="block text-sm font-medium mb-1">الوصف</label>
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={2000}
          defaultValue={business.description ?? ''}
          className="w-full border rounded px-3 py-2"
        />
      </div>
      <div>
        <label htmlFor="categoryId" className="block text-sm font-medium mb-1">التصنيف</label>
        <select
          id="categoryId"
          name="categoryId"
          required
          value={categoryId}
          onChange={e => setCategoryId(e.target.value)}
          className="w-full border rounded px-3 py-2"
          disabled={loadingCategories}
        >
          <option value="">{loadingCategories ? 'جاري تحميل التصنيفات...' : 'اختر تصنيفًا...'}</option>
          {orderCategoriesForSelect(categories).map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.depth > 0 ? `— ${cat.name}` : cat.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label htmlFor="city" className="block text-sm font-medium mb-1">المدينة (اختياري)</label>
          <input id="city" name="city" maxLength={120} defaultValue={business.city ?? ''} className="w-full border rounded px-3 py-2" />
        </div>
        <div>
          <label htmlFor="country" className="block text-sm font-medium mb-1">الدولة (اختياري)</label>
          <input id="country" name="country" maxLength={120} defaultValue={business.country ?? ''} className="w-full border rounded px-3 py-2" />
        </div>
      </div>

      {errorMsg && (
        <p className="text-red-600 text-sm" role="alert" aria-live="polite" aria-atomic="true">
          {errorMsg}
        </p>
      )}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={status === 'submitting' || loadingCategories}
          className="bg-brand text-white font-semibold px-4 py-2.5 rounded-lg disabled:opacity-50"
        >
          {status === 'submitting' ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
        </button>
        <Link href="/account" className="text-sm font-semibold text-brand underline">
          إلغاء
        </Link>
      </div>
    </form>
  );
}
