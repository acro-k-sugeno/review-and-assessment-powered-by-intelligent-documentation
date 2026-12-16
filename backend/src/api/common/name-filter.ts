// Prisma の contains が使う LIKE の特殊文字も名前の一部として扱う。
export function nameFilter(search?: string): { name?: { contains: string } } {
  return search
    ? { name: { contains: search.replace(/[\\%_]/g, "\\$&") } }
    : {};
}
