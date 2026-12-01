'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ApproveRejectButtons({ id }: { id: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (rejecting) reasonRef.current?.focus();
  }, [rejecting]);

  const handleDecision = async (
    decision: 'approved' | 'rejected',
    rejectionReason?: string,
  ): Promise<boolean> => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/queue/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ decision, rejectionReason }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert('Error: ' + (err.error || err));
        return false;
      }
      router.refresh();
      return true;
    } catch (err: unknown) {
      alert('Error: ' + (err instanceof Error ? err.message : 'Request failed'));
      return false;
    } finally {
      setLoading(false);
    }
  };

  const openReject = () => {
    setRejecting(true);
    setReason('');
    setReasonMissing(false);
  };

  const cancelReject = () => {
    setRejecting(false);
    setReason('');
    setReasonMissing(false);
  };

  const confirmReject = async () => {
    const trimmed = reason.trim();
    if (!trimmed) {
      setReasonMissing(true);
      return;
    }
    const ok = await handleDecision('rejected', trimmed);
    if (ok) {
      setRejecting(false);
      setReason('');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button
          onClick={() => handleDecision('approved')}
          disabled={loading}
          className="bg-brand text-white text-sm font-semibold px-4 py-2 rounded-lg disabled:opacity-50"
        >
          موافقة
        </button>
        <button
          onClick={openReject}
          disabled={loading}
          className="border-[1.5px] border-red-600 text-red-700 text-sm font-semibold px-4 py-2 rounded-lg disabled:opacity-50"
        >
          رفض
        </button>
      </div>
      {rejecting && (
        <div className="border border-line rounded-xl p-3 space-y-2 bg-white">
          <label className="block text-sm font-medium" htmlFor={`reject-reason-${id}`}>
            سبب الرفض
          </label>
          <textarea
            ref={reasonRef}
            id={`reject-reason-${id}`}
            aria-invalid={reasonMissing}
            aria-describedby={reasonMissing ? `reject-reason-error-${id}` : undefined}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setReasonMissing(false);
            }}
            rows={2}
            disabled={loading}
            className="w-full border border-line rounded-lg px-3 py-2 text-sm disabled:opacity-50"
          />
          {reasonMissing && (
            <p id={`reject-reason-error-${id}`} className="text-red-700 text-xs">أدخل سبب الرفض</p>
          )}
          <div className="flex gap-2">
            <button
              onClick={confirmReject}
              disabled={loading}
              className="bg-red-600 text-white text-sm font-semibold px-4 py-2 rounded-lg disabled:opacity-50"
            >
              تأكيد الرفض
            </button>
            <button
              onClick={cancelReject}
              disabled={loading}
              className="border-[1.5px] border-line text-ink-soft text-sm font-semibold px-4 py-2 rounded-lg disabled:opacity-50"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
