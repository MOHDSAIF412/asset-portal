import { describe, expect, it } from "vitest";
import { addressProblem, LABEL_STOCK, layoutSheets, scanPath, scanReturn, scanUrl } from "@/lib/labels";

describe("QR labels", () => {
  it("builds the address on the label", () => {
    expect(scanUrl("https://portal.example.com/", "AST-000012")).toBe("https://portal.example.com/q/AST-000012");
    expect(scanUrl("https://portal.example.com", "A/B 1")).toBe("https://portal.example.com/q/A%2FB%201");
  });
  it("returns people only to a scanned label after sign-in", () => {
    expect(scanReturn(scanPath("AST-000012"))).toBe("/scan/AST-000012");
    for (const bad of ["https://evil.example/scan/A", "//evil.example/scan/A", "/scan//evil.example", "/scan/..\\evil", "/assets", "/scan/A?x=1", "/scan/", null, undefined, ["/scan/A"]]) expect(scanReturn(bad)).toBeNull();
  });
  it("warns about addresses that won't work or won't last", () => {
    expect(addressProblem("http://localhost:3000")).toBe("local");
    expect(addressProblem("http://127.0.0.1:3000")).toBe("local");
    expect(addressProblem("https://asset-portal.203-0-113-5.sslip.io")).toBe("temporary");
    expect(addressProblem("http://192.168.1.20:3000")).toBe("temporary");
    expect(addressProblem("https://portal.example.com")).toBeNull();
  });
  it("fills sheets in order and skips used positions on the first one only", () => {
    expect(layoutSheets([1, 2, 3, 4, 5], 3)).toEqual([[1, 2, 3], [4, 5]]);
    expect(layoutSheets([1, 2, 3], 3, 2)).toEqual([[null, null, 1], [2, 3]]);
    expect(layoutSheets([1], 1, 5)).toEqual([[1]]);
    expect(layoutSheets([], 3, 2)).toEqual([]);
  });
  it("only offers stock that fits its page and its own QR code", () => {
    for (const s of LABEL_STOCK) {
      expect(s.qr + 4).toBeLessThanOrEqual(s.h);
      if (s.kind === "roll") continue;
      expect(Math.abs(2 * s.left + s.cols * s.w + (s.cols - 1) * s.gapX - 210)).toBeLessThan(0.2);
      expect(Math.abs(2 * s.top + s.rows * s.h - 297)).toBeLessThan(0.2);
    }
  });
});
