import { describe, expect, it } from 'vitest';
import LoginPage from '../../app/(auth)/login/page';

// صفحة الدخول مكون خادم: نستدعيها مباشرة ونفحص قيمة next الممررة للنموذج.
async function passedNext(next?: string): Promise<string> {
  const el = await LoginPage({ searchParams: Promise.resolve({ next }) });
  const children = Array.isArray(el.props.children) ? el.props.children : [el.props.children];
  const form = children.find((c: { props?: { next?: string } }) => c?.props?.next !== undefined);
  return form.props.next;
}

describe('معامل next — لا تحويل مفتوح', () => {
  it('يسمح بمسار داخلي', async () => {
    expect(await passedNext('/admin')).toBe('/admin');
    expect(await passedNext('/account')).toBe('/account');
  });

  it('يرفض رابطاً خارجياً كاملاً', async () => {
    expect(await passedNext('https://evil.example.com')).toBe('/');
  });

  it('يرفض مساراً نسبياً للبروتوكول //', async () => {
    expect(await passedNext('//evil.example.com')).toBe('/');
  });

  it('يرفض مخطط javascript:', async () => {
    expect(await passedNext('javascript:alert(1)')).toBe('/');
  });

  it('يرجع للرئيسية عند غياب المعامل', async () => {
    expect(await passedNext(undefined)).toBe('/');
  });
});
