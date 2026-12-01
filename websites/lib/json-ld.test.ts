import { describe, it, expect } from 'vitest';
import { buildBusinessJsonLd, jsonLdScript } from './json-ld';

const ORIGIN = 'https://directory.example';

describe('buildBusinessJsonLd', () => {
  it('emits LocalBusiness with name and canonical url', () => {
    const ld = buildBusinessJsonLd({ id: 'b1', name: 'مقهى النخيل', origin: ORIGIN });
    expect(ld['@context']).toBe('https://schema.org');
    expect(ld['@type']).toBe('LocalBusiness');
    expect(ld.name).toBe('مقهى النخيل');
    expect(ld.url).toBe(`${ORIGIN}/business/b1`);
  });

  it('omits url when no origin is configured', () => {
    const ld = buildBusinessJsonLd({ id: 'b1', name: 'x' });
    expect('url' in ld).toBe(false);
  });

  it('includes address only from city/country and only when present', () => {
    const none = buildBusinessJsonLd({ id: 'b1', name: 'x' });
    expect('address' in none).toBe(false);
    const cityOnly = buildBusinessJsonLd({ id: 'b1', name: 'x', city: 'الرياض' }) as {
      address: Record<string, string>;
    };
    expect(cityOnly.address).toEqual({ '@type': 'PostalAddress', addressLocality: 'الرياض' });
    const both = buildBusinessJsonLd({ id: 'b1', name: 'x', city: 'دبي', country: 'AE' }) as {
      address: Record<string, string>;
    };
    expect(both.address.addressCountry).toBe('AE');
  });

  it('trims description and omits it when empty', () => {
    const ld = buildBusinessJsonLd({ id: 'b1', name: 'x', description: '  وصف  ' });
    expect(ld.description).toBe('وصف');
    const empty = buildBusinessJsonLd({ id: 'b1', name: 'x', description: '   ' });
    expect('description' in empty).toBe(false);
  });

  it('includes aggregateRating only when there is at least one approved review', () => {
    const noReviews = buildBusinessJsonLd({ id: 'b1', name: 'x', ratingAvg: null, ratingCount: 0 });
    expect('aggregateRating' in noReviews).toBe(false);
    const withReviews = buildBusinessJsonLd({ id: 'b1', name: 'x', ratingAvg: 4.5, ratingCount: 2 }) as {
      aggregateRating: Record<string, unknown>;
    };
    expect(withReviews.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.5,
      reviewCount: 2,
    });
  });

  it('never includes internal fields', () => {
    const ld = buildBusinessJsonLd({ id: 'b1', name: 'x' });
    const keys = Object.keys(ld);
    for (const k of ['owner_id', 'status', 'rejection_reason', 'category_id']) {
      expect(keys).not.toContain(k);
    }
  });
});

describe('jsonLdScript', () => {
  it('escapes < so user content cannot break out of the script tag', () => {
    const ld = buildBusinessJsonLd({
      id: 'b1',
      name: '</script><script>alert(1)</script>',
      description: '<b>not html</b>',
    });
    const out = jsonLdScript(ld);
    expect(out).not.toContain('</script>');
    expect(out).not.toContain('<b>');
    expect(out).toContain('\\u003c/script\\u003e');
    // يبقى JSON صالحاً بعد الاستبدال
    expect(JSON.parse(out).name).toBe('</script><script>alert(1)</script>');
  });

  it('escapes > and & so markup and entities cannot form', () => {
    const out = jsonLdScript(buildBusinessJsonLd({ id: 'b1', name: 'a>b & c' }));
    expect(out).not.toContain('>');
    expect(out).not.toContain('&');
    expect(JSON.parse(out).name).toBe('a>b & c');
  });

  it('escapes U+2028 and U+2029 line separators', () => {
    const tricky = 'سطر\u2028جديد\u2029آخر';
    const out = jsonLdScript(buildBusinessJsonLd({ id: 'b1', name: tricky }));
    expect(out).not.toContain('\u2028');
    expect(out).not.toContain('\u2029');
    expect(JSON.parse(out).name).toBe(tricky);
  });
});
