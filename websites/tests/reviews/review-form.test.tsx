// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import ReviewForm from '../../components/ReviewForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

function renderForm() {
  act(() => {
    root.render(createElement(ReviewForm, { businessId: 'biz-1' }));
  });
}

function starButton(n: number): HTMLButtonElement {
  const btn = container.querySelector(`button[aria-label="${n} من 5"]`);
  if (!(btn instanceof HTMLButtonElement)) throw new Error(`star ${n} not found`);
  return btn;
}

function submitButton(): HTMLButtonElement {
  const btn = Array.from(container.querySelectorAll('button')).find((b) => b.type === 'submit');
  if (!(btn instanceof HTMLButtonElement)) throw new Error('submit not found');
  return btn;
}

async function submit() {
  const form = container.querySelector('form');
  if (!form) throw new Error('form not found');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  renderForm();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ReviewForm', () => {
  it('يعطّل الإرسال حتى يُختار تقييم بالنجوم', () => {
    expect(submitButton().disabled).toBe(true);
    act(() => starButton(4).click());
    expect(submitButton().disabled).toBe(false);
  });

  it('يرسل التقييم والتعليق للمسار الموجود ويعرض رسالة قيد المراجعة عند 201', async () => {
    fetchMock.mockResolvedValue({ status: 201 });
    act(() => starButton(5).click());
    const textarea = container.querySelector('textarea');
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('textarea not found');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, '  تجربة جيدة  ');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await submit();
    expect(fetchMock).toHaveBeenCalledWith('/api/businesses/biz-1/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 5, comment: 'تجربة جيدة' }),
    });
    expect(container.textContent).toContain('قيد المراجعة');
    expect(container.querySelector('form')).toBeNull();
  });

  it('يحذف التعليق الفارغ من جسم الطلب', async () => {
    fetchMock.mockResolvedValue({ status: 201 });
    act(() => starButton(3).click());
    await submit();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/businesses/biz-1/reviews',
      expect.objectContaining({ body: JSON.stringify({ rating: 3, comment: undefined }) }),
    );
  });

  it('يعرض رسالة التكرار عند 409 ولا يعرض نجاحًا', async () => {
    fetchMock.mockResolvedValue({ status: 409 });
    act(() => starButton(2).click());
    await submit();
    expect(container.textContent).toContain('قيّمت هذه الشركة من قبل');
    expect(container.textContent).not.toContain('قيد المراجعة');
  });

  it('يعرض رسالة خطأ صادقة عند فشل الخادم ولا يدّعي نجاحًا', async () => {
    fetchMock.mockResolvedValue({ status: 500 });
    act(() => starButton(1).click());
    await submit();
    expect(container.textContent).toContain('تعذر إرسال التقييم');
    expect(container.textContent).not.toContain('قيد المراجعة');
  });

  it('يعرض رسالة خطأ عند انقطاع الشبكة', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    act(() => starButton(4).click());
    await submit();
    expect(container.textContent).toContain('تعذر إرسال التقييم');
  });
});

describe('ReviewForm unknown commit guard',()=>{
  it('stops resubmission and checks the existing attempt without POSTing again',async()=>{
    fetchMock.mockResolvedValueOnce({status:500,json:async()=>({code:'WRITE_OUTCOME_UNKNOWN',requestId:'11111111-1111-4111-8111-111111111111'})});
    act(()=>starButton(5).click());await submit();expect(submitButton().disabled).toBe(true);
    expect(container.textContent).toContain('أوقفنا إعادة الإرسال');await submit();expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce({ok:true,json:async()=>({status:'unresolved'})});
    const check=Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='تحقق من نتيجة الطلب')!;
    await act(async()=>check.click());expect(fetchMock.mock.calls[1][0]).toContain('/api/write-attempts/');expect(submitButton().disabled).toBe(true);
    fetchMock.mockResolvedValueOnce({ok:true,json:async()=>({status:'committed'})});
    await act(async()=>check.click());expect(container.querySelector('form')).toBeNull();expect(container.textContent).toContain('قيد المراجعة');
    expect(fetchMock.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(1);
  });
});

describe('ReviewForm durable attempt reference',()=>{
  async function mount(owner='11111111-1111-4111-8111-111111111111'){
    await act(async()=>root.render(createElement(ReviewForm,{businessId:'biz-1',ownerId:owner,enableAttemptResume:true})));
  }
  it('stores an owner-scoped ID before POST and restores a no-POST check after lost HTTP response and remount',async()=>{
    await mount();let sentId='';
    fetchMock.mockImplementationOnce(async (_url,options)=>{
      sentId=options.headers['x-write-attempt-id'];expect(sessionStorage.getItem('directory-write:11111111-1111-4111-8111-111111111111:review:biz-1')).toBe(sentId);
      throw new Error('HTTP reply lost');
    });
    act(()=>starButton(5).click());await submit();expect(submitButton().disabled).toBe(true);expect(sentId).toMatch(/^[0-9a-f-]{36}$/);
    act(()=>root.unmount());root=createRoot(container);await mount();
    expect(container.textContent).toContain(sentId);expect(submitButton().disabled).toBe(true);expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce({ok:true,json:async()=>({status:'committed'})});
    const check=Array.from(container.querySelectorAll('button')).find(b=>b.textContent==='تحقق من نتيجة الطلب')!;
    await act(async()=>check.click());expect(container.querySelector('form')).toBeNull();expect(sessionStorage.length).toBe(0);
    expect(fetchMock.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(1);
  });
  it('does not expose the previous owner attempt when the authenticated owner changes',async()=>{
    const key='directory-write:11111111-1111-4111-8111-111111111111:review:biz-1';const id='88888888-8888-4888-8888-888888888888';sessionStorage.setItem(key,id);
    await mount();expect(container.textContent).toContain(id);
    await mount('22222222-2222-4222-8222-222222222222');expect(container.textContent).not.toContain(id);expect(fetchMock).not.toHaveBeenCalled();
  });
  it('fails closed before POST if the browser cannot persist the attempt reference',async()=>{
    await mount();vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('Unavailable');});
    act(()=>starButton(5).click());await submit();expect(fetchMock).not.toHaveBeenCalled();
  });
});

it('maintenance preserves input, shows no retry prompt and blocks a second POST',async()=>{
  fetchMock.mockResolvedValue({status:503,json:async()=>({code:'WRITE_PAUSED'})});
  act(()=>starButton(4).click());await submit();
  expect(container.textContent).toContain('لم يُحفظ هذا الطلب');
  expect(container.textContent).not.toContain('حاول مرة أخرى');
  expect(submitButton().disabled).toBe(true);expect(starButton(4).getAttribute('aria-checked')).toBe('true');
  await submit();expect(fetchMock).toHaveBeenCalledOnce();
});
