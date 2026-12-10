import type { ReviewResultDetail } from "../types";

/** Preserve sibling order and include every result once, including orphaned data. */
export function orderReviewResultsForPrint(items: ReviewResultDetail[]) {
  const ids = new Set(items.map((item) => item.checkId));
  const children = new Map<string, ReviewResultDetail[]>();
  const roots: ReviewResultDetail[] = [];
  for (const item of items) {
    const parent = item.checkList.parentId;
    if (!parent || !ids.has(parent)) {roots.push(item);}
    else {children.set(parent, [...(children.get(parent) ?? []), item]);}
  }
  const ordered: Array<{ item: ReviewResultDetail; level: number }> = [];
  const visited = new Set<string>();
  // The second pass retains cyclic/disconnected data instead of omitting results.
  for (const root of [...roots, ...items]) {
    const stack = [{ item: root, level: 0 }];
    while (stack.length) {
      const entry = stack.pop()!;
      if (visited.has(entry.item.id)) {continue;}
      visited.add(entry.item.id);
      ordered.push(entry);
      const descendants = children.get(entry.item.checkId) ?? [];
      for (let i = descendants.length - 1; i >= 0; i--)
        {stack.push({ item: descendants[i], level: entry.level + 1 });}
    }
  }
  return ordered;
}
