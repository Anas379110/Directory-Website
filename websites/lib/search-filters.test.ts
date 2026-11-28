import { describe, expect, it } from 'vitest';
import { escapeTerm, isUuid, parseBusinessFilters } from './search-filters';

describe('escapeTerm — تنقية مدخلات FR5 من رموز PostgREST', () => {
  it('يزيل رموز الصيغة ويعاملها كنص عادي', () => {
    expect(escapeTerm('a%b_c,d(e)f"g')).toBe('a b c d e f g');
  });
  it('يطيح المسافات المتكررة والأطراف', () => {
    expect(escapeTerm('  شركة   برمجة  ')).toBe('شركة برمجة');
  });
  it('يقص الإدخال الطويل عند 120 حرفًا', () => {
    expect(escapeTerm('x'.repeat(200))).toHaveLength(120);
  });
  it('إدخال من رموز الصيغة فقط يصبح فارغًا', () => {
    expect(escapeTerm('%_(),"')).toBe('');
  });
});

describe('isUuid', () => {
  it('يقبل معرّفًا صالحًا', () => {
    expect(isUuid('ca7e6001-0000-4000-8000-000000000001')).toBe(true);
  });
  it('يرفض نصًا عاديًا أو حقن استعلام', () => {
    expect(isUuid('شركات')).toBe(false);
    expect(isUuid('ca7e6001')).toBe(false);
    expect(isUuid('ca7e6001-0000-4000-8000-000000000001)or(1=1')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('parseBusinessFilters', () => {
  const get = (map: Record<string, string>) => (key: string) => map[key];
  it('يقرأ المعاملات ويزيل أطرافها', () => {
    const f = parseBusinessFilters(get({ q: ' برمجة ', city: ' حلب ', country: 'سوريا' }));
    expect(f).toMatchObject({ q: 'برمجة', city: 'حلب', country: 'سوريا', invalidCategory: false });
  });
  it('غياب المعاملات يعني قيمًا فارغة ولا بطلان', () => {
    const f = parseBusinessFilters(() => null);
    expect(f).toEqual({ q: '', category: '', city: '', country: '', invalidCategory: false });
  });
  it('تصنيف صالح لا يُعلَّم كباطل', () => {
    expect(parseBusinessFilters(get({ category: 'ca7e6001-0000-4000-8000-000000000001' })).invalidCategory).toBe(false);
  });
  it('تصنيف غير صالح يُعلَّم بدل إسقاط الاستعلام بخطأ 500', () => {
    const f = parseBusinessFilters(get({ category: 'not-a-uuid' }));
    expect(f.category).toBe('not-a-uuid');
    expect(f.invalidCategory).toBe(true);
  });
});
