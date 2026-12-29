import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIONS, CHECKED, MODULES } from "@/lib/permissions";

/** Every "module:action" string in the code, outside the catalogue itself. */
function permissionsInCode() {
  const root = path.resolve(__dirname, "../../src");
  const known = new Set(Object.keys(MODULES).flatMap((m) => Object.keys(ACTIONS).map((a) => `${m}:${a}`)));
  const found = new Set<string>();
  for (const f of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(f) || f.endsWith(path.join("lib", "permissions.ts"))) continue;
    for (const [, p] of readFileSync(path.join(root, f), "utf8").matchAll(/["'`]([a-z_]+:[a-z]+)["'`]/g)) if (known.has(p)) found.add(p);
  }
  return [...found].sort();
}

describe("roles page", () => {
  it("offers exactly the permissions the code checks", () => {
    const offered = Object.entries(CHECKED).flatMap(([m, acts]) => acts.map((a) => `${m}:${a}`));
    expect(offered.sort()).toEqual(permissionsInCode());
  });
});
