// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

import EditBusinessForm from '../../components/EditBusinessForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const BIZ = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'شركة تجريبية',
  description: 'وصف قائم',
  category_id: 'ca7e6001-0000-4000-8000-000000000011',
  city: 'الرياض',
  country: 'السعودية',
  status: 'approved' as const,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  fetchMock.mockImplementation((url: string) =>
    url === '/api/categories'
      ? Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ id: BIZ.category_id, name: 'شركات برمجة وتقنية', parent_id: null }] }) })
      : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data: BIZ }) }),
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(EditBusinessForm, { business: BIZ })); });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function fill(name: string, value: string) {
  const field = container.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement;
  act(() => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  const form = container.querySelector('form') as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

it('يعرض الحقول معبأة بالقيم الحالية', () => {
  expect((container.querySelector('[name="name"]') as HTMLInputElement).value).toBe('شركة تجريبية');
  expect((container.querySelector('[name="description"]') as HTMLTextAreaElement).value).toBe('وصف قائم');
  expect((container.querySelector('[name="city"]') as HTMLInputElement).value).toBe('الرياض');
  expect((container.querySelector('[name="country"]') as HTMLInputElement).value).toBe('السعودية');
});

it('يرسل PATCH للمسار الصحيح ويظهر النجاح', async () => {
  fill('name', 'شركة معدلة');
  await submit();
  const patchCall = fetchMock.mock.calls.find(([url]) => url !== '/api/categories');
  expect(patchCall?.[0]).toBe(`/api/businesses/${BIZ.id}`);
  expect((patchCall?.[1] as { method: string }).method).toBe('PATCH');
  const sent = JSON.parse((patchCall?.[1] as { body: string }).body);
  expect(sent.name).toBe('شركة معدلة');
  expect(sent.status).toBeUndefined();
  expect(container.textContent).toContain('تم حفظ التعديلات بنجاح');
});

function mockPatchReturning(returnedStatus: 'pending' | 'approved' | 'rejected') {
  fetchMock.mockImplementation((url: string) =>
    url === '/api/categories'
      ? Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ id: BIZ.category_id, name: 'شركات برمجة وتقنية', parent_id: null }] }) })
      : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data: { ...BIZ, status: returnedStatus } }) }),
  );
}

it('يُعلم المالك أن تعديل سجل معتمد يعيده إلى المراجعة عندما يعيد الخادم الحالة pending', async () => {
  mockPatchReturning('pending');
  await submit();
  expect(container.textContent).toContain('أُعيد الآن إلى قيد المراجعة');
});

it('لا يُظهر الإشعار عندما يبقي الخادم الحالة approved (حفظ بلا تغيير أو migration غير مُطبّقة)', async () => {
  mockPatchReturning('approved');
  await submit();
  expect(container.textContent).toContain('تم حفظ التعديلات بنجاح');
  expect(container.textContent).not.toContain('أُعيد الآن إلى قيد المراجعة');
});

it('لا يُظهر إشعار إعادة المراجعة لسجل غير معتمد', async () => {
  mockPatchReturning('pending');
  act(() => root.unmount());
  container.remove();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(EditBusinessForm, { business: { ...BIZ, status: 'pending' } })); });
  await submit();
  expect(container.textContent).toContain('تم حفظ التعديلات بنجاح');
  expect(container.textContent).not.toContain('أُعيد الآن إلى قيد المراجعة');
});

it('429 يظهر رسالة حد المعدل', async () => {
  fetchMock.mockImplementation((url: string) =>
    url === '/api/categories'
      ? Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
      : Promise.resolve({ ok: false, status: 429, json: () => Promise.resolve({}) }),
  );
  fill('name', 'شركة معدلة');
  await submit();
  expect(container.textContent).toContain('محاولات كثيرة');
});

it('404 يظهر رسالة السجل غير موجود', async () => {
  fetchMock.mockImplementation((url: string) =>
    url === '/api/categories'
      ? Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) })
      : Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) }),
  );
  fill('name', 'شركة معدلة');
  await submit();
  expect(container.textContent).toContain('السجل غير موجود');
});
