// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

import ChangePasswordForm from '../../components/auth/ChangePasswordForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(ChangePasswordForm));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function submit(current: string, password: string, confirm: string) {
  const form = container.querySelector('form')!;
  const set = (name: string, value: string) => {
    const input = form.querySelector(`input[name="${name}"]`) as HTMLInputElement;
    input.value = value;
  };
  set('current', current);
  set('password', password);
  set('confirm', confirm);
  act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

it('يرفض عدم تطابق كلمتي المرور الجديدتين محليًا دون أي طلب شبكة', async () => {
  submit('current-secret-1', 'next-secret-99', 'different-99');
  await flush();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(container.textContent).toContain('غير متطابقتين');
});

it('يرفض كلمة جديدة أقصر من 8 محليًا دون أي طلب شبكة', async () => {
  submit('current-secret-1', 'short', 'short');
  await flush();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(container.textContent).toContain('8 أحرف');
});

it('يرسل الحالية والجديدة إلى المسار ويعرض رسالة الخادم عند الخطأ', async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    status: 401,
    json: async () => ({ error: 'كلمة المرور الحالية غير صحيحة' }),
  });
  submit('current-secret-1', 'next-secret-99', 'next-secret-99');
  await flush();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe('/api/auth/change-password');
  expect(JSON.parse(String(init.body))).toEqual({
    currentPassword: 'current-secret-1',
    password: 'next-secret-99',
  });
  expect(container.textContent).toContain('كلمة المرور الحالية غير صحيحة');
});

it('يعرض حالة النجاح ويعيد ضبط الحقول بعد التحديث', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
  submit('current-secret-1', 'next-secret-99', 'next-secret-99');
  await flush();
  expect(container.textContent).toContain('حُدّثت كلمة المرور');
  const input = container.querySelector('input[name="current"]') as HTMLInputElement | null;
  expect(input?.value ?? '').toBe('');
});
