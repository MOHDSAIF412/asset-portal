/**
 * Puts rows with a materialised id path into reading order: each parent, then its children by name
 * ("Level 2" before "Level 10"). Paths are made of ids, so sorting by path alone looks random.
 * A row whose parent is not in the list is treated as a top-level row.
 */
export function treeOrder<T extends { id: string; path: string; name: string }>(rows: T[]): T[] {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string, T[]>();
  for (const r of rows) {
    const above = r.path.split("/").filter(Boolean).slice(0, -1).reverse();
    const parent = above.find((id) => ids.has(id)) ?? "";
    const list = children.get(parent);
    if (list) list.push(r);
    else children.set(parent, [r]);
  }
  const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const out: T[] = [];
  const walk = (parent: string) => {
    for (const r of (children.get(parent) ?? []).sort((a, b) => byName.compare(a.name, b.name))) {
      out.push(r);
      walk(r.id);
    }
  };
  walk("");
  return out;
}
