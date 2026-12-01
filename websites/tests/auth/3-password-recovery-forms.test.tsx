// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

vi.mock('../../components/auth/AuthChallenge', () => ({
  default: ({ onToken }: { onToken: (value: string) => void }) =>
    createElement('button', { type: 'button', 'data-challenge': 'fixture', onClick: () => onToken('local-challenge') }, 'Local challenge'),
}));

import ResetRequestForm from '../../components/auth/ResetRequestForm';
import ResetConfirmForm from '../../components/auth/ResetConfirmForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_AUTH_CAPTCHA;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function fill(name: string, value: string) {
  const input = container.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  const form = container.querySelector('form') as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

it('request form posts the email and shows the generic confirmation', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  act(() => { root.render(createElement(ResetRequestForm)); });
  fill('email', 'local@example.test');
  await submit();
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/reset-request', expect.objectContaining({ method: 'POST' }));
  expect(container.textContent).toContain('إذا كان هذا البريد مسجلًا');
});

it('request form surfaces the rate-limit message on 429', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 429 });
  act(() => { root.render(createElement(ResetRequestForm)); });
  fill('email', 'local@example.test');
  await submit();
  expect(container.textContent).toContain('محاولات كثيرة');
});

it('confirm form verifies the link before showing the password form', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  await act(async () => { root.render(createElement(ResetConfirmForm, { code: 'local-code' })); });
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/reset-confirm', expect.objectContaining({ method: 'POST' }));
  expect(container.querySelector('input[name="password"]')).not.toBeNull();
});

it('confirm form rejects mismatched passwords without calling the API', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  await act(async () => { root.render(createElement(ResetConfirmForm, { code: 'local-code' })); });
  fetchMock.mockClear();
  fill('password', 'local-new-password');
  fill('confirm', 'different-password');
  await submit();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(container.textContent).toContain('غير متطابقتين');
});

it('confirm form completes on success and offers the account link', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  await act(async () => { root.render(createElement(ResetConfirmForm, { code: 'local-code' })); });
  fill('password', 'local-new-password');
  fill('confirm', 'local-new-password');
  await submit();
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/update-password', expect.objectContaining({ method: 'POST' }));
  expect(container.textContent).toContain('تم تعيين كلمة المرور الجديدة بنجاح');
});

it('confirm form surfaces the server message on failure instead of a generic retry', async () => {
  fetchMock.mockImplementation((url: string) =>
    url === '/api/auth/reset-confirm'
      ? Promise.resolve({ ok: true, status: 200 })
      : Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'حُدّثت كلمة المرور، لكن تعذر إنهاء الجلسات الأخرى. أعد تسجيل الدخول من أجهزتك الأخرى.' }) }),
  );
  await act(async () => { root.render(createElement(ResetConfirmForm, { code: 'local-code' })); });
  fill('password', 'local-new-password');
  fill('confirm', 'local-new-password');
  await submit();
  expect(container.textContent).toContain('تعذر إنهاء الجلسات الأخرى');
});

it('confirm form shows the expired-link state when verification fails', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 400 });
  await act(async () => { root.render(createElement(ResetConfirmForm, { code: 'local-expired' })); });
  expect(container.textContent).toContain('غير صالح أو منتهي الصلاحية');
  expect(container.querySelector('input[name="password"]')).toBeNull();
});
