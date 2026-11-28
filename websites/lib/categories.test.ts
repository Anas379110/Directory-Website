import { describe, it, expect } from 'vitest';
import { categoryWithChildrenIds, orderCategoriesForSelect } from './categories';

describe('orderCategoriesForSelect', () => {
  const rows = [
    { id: 'b2', name: 'فرع 2', parent_id: 'b' },
    { id: 'a', name: 'رئيسي أ', parent_id: null },
    { id: 'b', name: 'رئيسي ب', parent_id: null },
    { id: 'b1', name: 'فرع 1', parent_id: 'b' },
    { id: 'x', name: 'يتيم', parent_id: 'missing' },
  ];

  it('يعرض الرئيسي ثم فروعه مباشرة بالترتيب الهرمي', () => {
    const out = orderCategoriesForSelect(rows);
    expect(out.map((o) => o.id)).toEqual(['a', 'b', 'b2', 'b1', 'x']); // الفروع بترتيب ورودها في المصدر
    expect(out.find((o) => o.id === 'b1')?.depth).toBe(1);
    expect(out.find((o) => o.id === 'a')?.depth).toBe(0);
  });

  it('يتعامل مع قائمة فارغة', () => {
    expect(orderCategoriesForSelect([])).toEqual([]);
  });
});

describe('categoryWithChildrenIds — تصفية FR5 بتصنيف رئيسي تشمل فروعه', () => {
  const rows = [
    { id: 'p', name: 'رئيسي', parent_id: null },
    { id: 'c1', name: 'فرع 1', parent_id: 'p' },
    { id: 'c2', name: 'فرع 2', parent_id: 'p' },
    { id: 'other', name: 'آخر', parent_id: null },
    { id: 'gc', name: 'حفيد', parent_id: 'c1' },
  ];

  it('يعيد الرئيسي مع فروعه المباشرة فقط', () => {
    expect(categoryWithChildrenIds(rows, 'p')).toEqual(['p', 'c1', 'c2']);
  });

  it('تصنيف فرعي يعيد نفسه مع فروعه المباشرة', () => {
    expect(categoryWithChildrenIds(rows, 'c1')).toEqual(['c1', 'gc']);
  });

  it('تصنيف بلا فروع يعيد نفسه فقط', () => {
    expect(categoryWithChildrenIds(rows, 'other')).toEqual(['other']);
  });
});
