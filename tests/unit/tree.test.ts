import { describe, expect, it } from "vitest";
import { treeOrder } from "@/lib/tree";

const row = (id: string, path: string, name: string) => ({ id, path, name });

describe("treeOrder", () => {
  it("lists each parent before its children, siblings by name with numbers in order", () => {
    const rows = [row("z", "/r/z/", "Level 10"), row("r", "/r/", "Tower"), row("a", "/r/a/", "Level 2"), row("k", "/r/z/k/", "Pump room"), row("b", "/b/", "Annex")];
    expect(treeOrder(rows).map((r) => r.name)).toEqual(["Annex", "Tower", "Level 2", "Level 10", "Pump room"]);
  });
  it("keeps rows whose parent is hidden", () => {
    const rows = [row("k", "/r/z/k/", "Pump room"), row("r", "/r/", "Tower")];
    expect(treeOrder(rows).map((r) => r.name)).toEqual(["Tower", "Pump room"]);
    expect(treeOrder([rows[0]])).toHaveLength(1);
  });
});
