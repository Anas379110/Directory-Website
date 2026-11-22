// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// نموذج تسجيل الشركة (FR7): الأداة تُعرض صراحة بمعالجات، ونختبرها هنا بمحاكاة
// window.turnstile (بلا مفاتيح حقيقية ولا iframe): نجاح التحدي يخزن التوكن،
// ومعالجا error/expired يمسحانه. داخل iframe الفعلي ملك Cloudflare ويُتحقق منه عند النشر.

const fetchMock = vi.hoisted(() => vi.fn());
vi.stubGlobal('fetch', fetchMock);

const UUID = '11111111-1111-4111-8111-111111111111';

import RegistrationForm from '../../components/RegistrationForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type TurnstileOptions = {
  sitekey?: string;
  callback?: (token: string) => void;
  'error-callback'?: () => void;
  'expired-callback'?: () => void;
};

let container: HTMLDivElement;
let root: Root;
let renderMock: Mock;
let resetMock: Mock;
let widgetOptions: TurnstileOptions;

function categoriesResponse() {
  return { ok: true, json: async () => ({ data: [{ id: UUID, name: 'قانونية' }] }) };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'test-sitekey');
  widgetOptions = {};
  renderMock = vi.fn((el: HTMLElement, opts: TurnstileOptions) => {
    widgetOptions = opts;
    el.appendChild(document.createElement('div')); // يحاكي حقن الأداة للحاوية
  });
  resetMock = vi.fn();
  (window as unknown as { turnstile?: unknown }).turnstile = { render: renderMock, reset: resetMock };
  fetchMock.mockImplementation(async () => categoriesResponse());
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(RegistrationForm));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (window as unknown as { turnstile?: unknown }).turnstile;
  vi.unstubAllEnvs();
});

function fillValid() {
  (container.querySelector('input[name="name"]') as HTMLInputElement).value = 'شركة الاختبار';
  (container.querySelector('select[name="categoryId"]') as HTMLSelectElement).value = UUID;
}

async function submit() {
  const form = container.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('RegistrationForm — عرض الأداة صراحة', () => {
  it('يستدعي turnstile.render بمعالجات النجاح والخطأ والانتهاء', () => {
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(typeof widgetOptions.callback).toBe('function');
    expect(typeof widgetOptions['error-callback']).toBe('function');
    expect(typeof widgetOptions['expired-callback']).toBe('function');
  });

  it('بلا توكن: يُحجب الإرسال أماميًا ولا يصل الخادم أصلًا', async () => {
    fillValid();
    await submit();
    expect(container.textContent).toContain('تحقق من الحقول المطلوبة');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/businesses'))).toBe(false);
  });

  it('نجاح التحدي: التوكن يُمرر كما هو إلى الخادم', async () => {
    fillValid();
    act(() => widgetOptions.callback!('test-widget-token'));
    await submit();
    const postCall = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/businesses'));
    expect(postCall).toBeTruthy();
    expect(JSON.parse(String(postCall![1]?.body)).turnstileToken).toBe('test-widget-token');
  });

  it('error-callback: يمسح التوكن المخزن ويمنع الإرسال ويعرض رسالة', async () => {
    fillValid();
    act(() => widgetOptions.callback!('test-widget-token'));
    act(() => widgetOptions['error-callback']!());
    await submit();
    expect(container.textContent).toContain('تعذر التحقق الأمني');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/businesses'))).toBe(false);
  });

  it('expired-callback: توكن منتهٍ لا يُرسل للخادم', async () => {
    fillValid();
    act(() => widgetOptions.callback!('stale-token'));
    act(() => widgetOptions['expired-callback']!());
    await submit();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/businesses'))).toBe(false);
  });

  it('رفض الخادم: يمسح التوكن ويعيد ضبط الأداة لمحاولة جديدة', async () => {
    fetchMock.mockImplementation(async (input) => {
      if (String(input).includes('/api/categories')) return categoriesResponse();
      return { ok: false, status: 400, json: async () => ({ error: 'فشل التحقق الأمني (Turnstile)' }) };
    });
    fillValid();
    act(() => widgetOptions.callback!('test-widget-token'));
    await submit();
    expect(resetMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('فشل التحقق الأمني');
  });

  it('نجاح الإرسال: لا إعادة ضبط، ورسالة قيد المراجعة', async () => {
    fetchMock.mockImplementation(async (input) => {
      if (String(input).includes('/api/categories')) return categoriesResponse();
      return { ok: true, status: 201, json: async () => ({ data: { id: 'b1' } }) };
    });
    fillValid();
    act(() => widgetOptions.callback!('test-widget-token'));
    await submit();
    expect(resetMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('قيد المراجعة');
  });

  it('بلا مفتاح موقع: لا يستدعي render ويُظهر رسالة الفشل الصادقة', async () => {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    renderMock.mockClear(); // مسح نداء عرض beforeEach الذي جرى بوجود المفتاح
    act(() => root.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement(RegistrationForm));
    });
    expect(renderMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('تعذر التحقق الأمني');
  });
});

describe('RegistrationForm unknown outcome',()=>{
  it('blocks a second POST and checks the preallocated request ID without a new Turnstile attempt',async()=>{
    fetchMock.mockImplementation(async input=>{
      if(String(input).includes('/api/categories'))return categoriesResponse();
      if(String(input).includes('/api/write-attempts/'))return {ok:true,json:async()=>({status:'committed'})};
      return {ok:false,status:500,json:async()=>({code:'WRITE_OUTCOME_UNKNOWN',requestId:UUID})};
    });
    fillValid();act(()=>widgetOptions.callback!('single-use-fixture'));await submit();
    expect(container.textContent).toContain('أوقفنا إعادة الإرسال');expect((container.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await submit();expect(fetchMock.mock.calls.filter(([,opts])=>opts?.method==='POST')).toHaveLength(1);
    expect(resetMock).not.toHaveBeenCalled();
    const check=Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='تحقق من نتيجة الطلب')!;
    await act(async()=>check.click());expect(container.textContent).toContain('قيد المراجعة');expect(fetchMock.mock.calls.filter(([,opts])=>opts?.method==='POST')).toHaveLength(1);
  });
});

it('maintenance keeps fields, disables resubmit and never resets Turnstile',async()=>{
  fillValid();await act(async()=>widgetOptions.callback?.('local-token'));
  fetchMock.mockResolvedValue({ok:false,status:503,json:async()=>({code:'WRITE_PAUSED'})});
  const count=fetchMock.mock.calls.length;await submit();
  expect(container.textContent).toContain('لم يُحفظ هذا الطلب');
  expect((container.querySelector('button[type="submit"]')as HTMLButtonElement).disabled).toBe(true);
  expect((container.querySelector('input[name="name"]')as HTMLInputElement).value).toBe('شركة الاختبار');
  expect(resetMock).not.toHaveBeenCalled();await submit();expect(fetchMock.mock.calls.length).toBe(count+1);
});
