// @vitest-environment jsdom
// Interaction tests for the admin inline reject dialog: no window.prompt,
// required Arabic reason, cancel path, and unchanged API payload.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import ApproveRejectButtons from '../../app/admin/ApproveRejectButtons';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(ApproveRejectButtons, { id: 'b1' }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function buttonByText(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === text,
  );
  if (!found) throw new Error(`button not found: ${text}`);
  return found as HTMLButtonElement;
}

async function click(text: string) {
  await act(async () => {
    buttonByText(text).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

const nativeValueSetter = Object.getOwnPropertyDescriptor(
  window.HTMLTextAreaElement.prototype,
  'value',
)!.set!;

async function typeReason(value: string) {
  const textarea = container.querySelector('textarea')!;
  await act(async () => {
    nativeValueSetter.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('ApproveRejectButtons inline reject dialog', () => {
  it('shows no dialog initially', () => {
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.textContent).not.toContain('تأكيد الرفض');
  });

  it('opens the dialog on رفض and requires a reason before calling the API', async () => {
    await click('رفض');
    expect(container.querySelector('textarea')).not.toBeNull();
    await click('تأكيد الرفض');
    expect(container.textContent).toContain('أدخل سبب الرفض');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('moves focus to the reason textarea when the dialog opens', async () => {
    await click('رفض');
    expect(document.activeElement).toBe(container.querySelector('textarea'));
  });

  it('connects the validation message with aria-describedby and sets aria-invalid', async () => {
    await click('رفض');
    const textarea = container.querySelector('textarea')!;
    expect(textarea.getAttribute('aria-invalid')).toBe('false');
    expect(textarea.getAttribute('aria-describedby')).toBeNull();
    await click('تأكيد الرفض');
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    const describedby = textarea.getAttribute('aria-describedby');
    expect(describedby).toBe('reject-reason-error-b1');
    expect(container.querySelector(`#${describedby}`)!.textContent).toBe('أدخل سبب الرفض');
    await typeReason('سبب وهمي');
    expect(textarea.getAttribute('aria-invalid')).toBe('false');
    expect(textarea.getAttribute('aria-describedby')).toBeNull();
  });

  it('treats a whitespace-only reason as missing', async () => {
    await click('رفض');
    await typeReason('   ');
    await click('تأكيد الرفض');
    expect(container.textContent).toContain('أدخل سبب الرفض');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the trimmed reason with the unchanged payload and closes on success', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await click('رفض');
    await typeReason('  معلومات ناقصة  ');
    await click('تأكيد الرفض');
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/queue/b1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'rejected', rejectionReason: 'معلومات ناقصة' }),
    });
    expect(mocks.refresh).toHaveBeenCalled();
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('keeps the dialog open when the API fails', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'x' }) });
    const alertMock = vi.fn();
    vi.stubGlobal('alert', alertMock);
    await click('رفض');
    await typeReason('سبب وهمي');
    await click('تأكيد الرفض');
    expect(container.querySelector('textarea')).not.toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('cancel closes the dialog without any API call', async () => {
    await click('رفض');
    await typeReason('سبب وهمي');
    await click('إلغاء');
    expect(container.querySelector('textarea')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('approve still sends the approved decision without a reason', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await click('موافقة');
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/queue/b1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved', rejectionReason: undefined }),
    });
    expect(mocks.refresh).toHaveBeenCalled();
  });
});
