// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ assign: vi.fn() }));
vi.stubGlobal('location', { ...window.location, assign: mocks.assign });
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
import SignOutButton from '../../components/auth/SignOutButton';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(SignOutButton));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function click() {
  const button = container.querySelector('button')!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('SignOutButton — لا ادعاء خروج بلا تأكيد', () => {
  it('نجاح مؤكد من مسار الخادم: ثم تحويل للرئيسية', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    await click();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
    expect(mocks.assign).toHaveBeenCalledWith('/');
    expect(container.textContent).not.toContain('تعذر تسجيل الخروج');
  });

  it('فشل مُعاد من الخادم: رسالة إعادة محاولة ولا تحويل', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500 });
    await click();
    expect(container.textContent).toContain('تعذر تسجيل الخروج، أعد المحاولة');
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it('استثناء شبكة: رسالة إعادة محاولة ولا تحويل', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    await click();
    expect(container.textContent).toContain('تعذر تسجيل الخروج، أعد المحاولة');
    expect(mocks.assign).not.toHaveBeenCalled();
  });
});
