// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  signUp: vi.fn(),
  createClient: vi.fn(),
  assign: vi.fn(),
  challengeToken: vi.fn(),
}));
// المكوّن ينتقل عبر window.location.assign بعد الدخول (تنقّل كامل يضمن جلسة الخادم)
vi.stubGlobal('location', { ...window.location, assign: mocks.assign });
vi.mock('../../lib/supabase/client', () => ({ createClient: mocks.createClient }));

vi.mock('../../components/auth/AuthChallenge', () => ({default: ({onToken}: {onToken:(value:string)=>void}) => createElement('button',{type:'button','data-challenge':'fixture',onClick:()=>onToken('local-challenge')},'Local challenge')}));

import LoginForm from '../../components/auth/LoginForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_AUTH_CAPTCHA;
  mocks.createClient.mockReturnValue({
    auth: { signInWithPassword: mocks.signIn, signUp: mocks.signUp },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(createElement(LoginForm, { next: '/account' }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function fill(name: string, value: string) {
  const input = container.querySelector(`input[name="${name}"]`) as HTMLInputElement;
  input.value = value;
}

async function submit() {
  const form = container.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('LoginForm — دخول (عبر مسار الخادم)', () => {
  it('نجاح: يرسل بيانات الدخول لمسار الخادم ويحوّل إلى next', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    fill('email', 'user@example.com');
    fill('password', 'password123');
    await submit();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', password: 'password123' }),
    });
    expect(mocks.assign).toHaveBeenCalledWith('/account');
  });

  it('فشل 401: رسالة خطأ عربية ولا تحويل', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 });
    fill('email', 'user@example.com');
    fill('password', 'wrong-pass');
    await submit();
    expect(container.textContent).toContain('بيانات الدخول غير صحيحة');
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it('429: رسالة محاولات كثيرة ولا تحويل', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 429 });
    fill('email', 'user@example.com');
    fill('password', 'password123');
    await submit();
    expect(container.textContent).toContain('محاولات كثيرة');
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it('استثناء شبكة: رسالة صادقة بدل انهيار ولا تحويل', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    fill('email', 'user@example.com');
    fill('password', 'password123');
    await submit();
    expect(container.textContent).toContain('المصادقة غير مهيأة في هذه البيئة حاليًا');
    expect(mocks.assign).not.toHaveBeenCalled();
  });
});

describe('LoginForm — إنشاء حساب', () => {
  async function switchToSignup() {
    const toggle = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('type') === 'button'
    )!;
    await act(async () => {
      toggle.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }

  it('نجاح: رسالة تأكيد البريد', async () => {
    mocks.signUp.mockResolvedValue({ error: null });
    await switchToSignup();
    fill('email', 'new@example.com');
    fill('password', 'password123');
    await submit();
    expect(mocks.signUp).toHaveBeenCalledWith({ email: 'new@example.com', password: 'password123', options: { emailRedirectTo: new URL('/login',window.location.origin).href } });
    expect(container.textContent).toContain('تحقق من بريدك الإلكتروني لتأكيد الحساب');
  });

  it('فشل: رسالة خطأ ولا تأكيد زائف', async () => {
    mocks.signUp.mockResolvedValue({ error: { message: 'exists' } });
    await switchToSignup();
    fill('email', 'new@example.com');
    fill('password', 'password123');
    await submit();
    expect(container.textContent).toContain('تعذر إنشاء الحساب');
    expect(container.textContent).not.toContain('تحقق من بريدك');
  });
});

it('signup cannot submit without challenge and passes token to Supabase once', async()=>{
 process.env.NEXT_PUBLIC_AUTH_CAPTCHA='true';
 act(()=>root.render(createElement(LoginForm,{next:'/account'})));
 const toggle=Array.from(container.querySelectorAll('button')).find(b=>b.textContent?.includes('لا حساب'))!;
 await act(async()=>{toggle.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
 fill('email','new@example.test');fill('password','password123');
 await submit();expect(mocks.signUp).not.toHaveBeenCalled();
 const challenge=container.querySelector('[data-challenge]')!;
 await act(async()=>{challenge.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
 mocks.signUp.mockResolvedValue({error:null});await submit();
 expect(mocks.signUp).toHaveBeenCalledExactlyOnceWith({email:'new@example.test',password:'password123',options:{emailRedirectTo:new URL('/login',window.location.origin).href,captchaToken:'local-challenge'}});
});
it('login passes fresh challenge to server rather than local Siteverify',async()=>{
 process.env.NEXT_PUBLIC_AUTH_CAPTCHA='true';act(()=>root.render(createElement(LoginForm,{next:'/account'})));
 await act(async()=>{container.querySelector('[data-challenge]')!.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
 fill('email','new@example.test');fill('password','password123');fetchMock.mockResolvedValue({ok:true,status:200});await submit();
 expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/auth/login',expect.objectContaining({body:JSON.stringify({email:'new@example.test',password:'password123',captchaToken:'local-challenge'})}));
});

it('confirmation strips code before a single server exchange, even in strict rerenders',async()=>{
 act(()=>root.unmount());root=createRoot(container);
 const original=window.location.href;
 window.history.replaceState(null,'','/login?code=local-pkce-code');
 Object.assign(window.location,{href:new URL('/login?code=local-pkce-code',original).href});
 fetchMock.mockResolvedValue({ok:true,status:200});
 await act(async()=>{root.render(createElement(LoginForm,{next:'/account'}));});
 expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/auth/confirm',expect.objectContaining({body:JSON.stringify({code:'local-pkce-code'})}));
 expect(window.history.state).toBeNull();
 act(()=>root.render(createElement(LoginForm,{next:'/account'})));
 expect(fetchMock).toHaveBeenCalledTimes(1);
 window.history.replaceState(null,'',original);
 Object.assign(window.location,{href:original});
});
