export type CategoryRow = { id: string; name: string; parent_id: string | null };

export type OrderedCategory = { id: string; name: string; depth: number };

/** يرتّب التصنيفات هرميًا للعرض: رئيسي ثم فروعه مباشرة، وأي فرع يتيم في النهاية. */
export function orderCategoriesForSelect(categories: CategoryRow[]): OrderedCategory[] {
  const tops = categories.filter((c) => !c.parent_id);
  const out: OrderedCategory[] = [];
  for (const top of tops) {
    out.push({ id: top.id, name: top.name, depth: 0 });
    for (const child of categories.filter((c) => c.parent_id === top.id)) {
      out.push({ id: child.id, name: child.name, depth: 1 });
    }
  }
  const known = new Set(out.map((o) => o.id));
  for (const orphan of categories.filter((c) => !known.has(c.id))) {
    out.push({ id: orphan.id, name: orphan.name, depth: 0 });
  }
  return out;
}

/** معرّفات التصنيف وفروعه المباشرة — اختيار تصنيف رئيسي يشمل فروعه (FR2/FR5). */
export function categoryWithChildrenIds(categories: CategoryRow[], parentId: string): string[] {
  return [parentId, ...categories.filter((c) => c.parent_id === parentId).map((c) => c.id)];
}
