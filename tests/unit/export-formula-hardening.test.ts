import { describe, expect, it } from "vitest";
import { csvCell } from "@/modules/exports/csv";
import { neutralizeFormula } from "@/modules/exports/safe";

describe("inyección de fórmulas: espacios, caracteres de control y teléfonos", () => {
  const dangerous = [
    "=1+1", "+1+1", "-1+1", "@SUM(1)", " =1+1", "   +cmd|' /C calc'!A0", " =1", "　@x", "​=1", "\t=1", "\r=1", "\n=1",
    "\u0001=1", "\u0000+1", "\u001F@x", "\u007F=1", "\u0085=1", "＝1", "＋1", "－1", "＠x", "−1+1",
  ];
  it.each(dangerous)("neutraliza %j", (v) => { expect(neutralizeFormula(v).startsWith("'")).toBe(true); });
  it.each(dangerous)("csvCell (rutas CSV antiguas) neutraliza %j", (v) => { expect(csvCell(v).startsWith(`"'`)).toBe(true); });
  it("teléfonos legítimos intactos; con letras o símbolos de fórmula no", () => {
    for (const v of ["+54 9 11 5555-1234", "011 4444-5555", "(011) 4444 5555", "+5491155550000"]) expect(neutralizeFormula(v, { phone: true })).toBe(v);
    for (const v of [" +54 9 11 5555-1234 x", "+54=1", "+54@1", "=+54 11 5555-1234", "+cmd|calc", "\t+54 11 5555-1234"]) expect(neutralizeFormula(v, { phone: true }).startsWith("'")).toBe(true);
  });
  it("texto normal y números no se alteran", () => {
    for (const v of ["Cancha 1", "María — Pérez", "5-1 ganamos", "a=b", "x@y.com"]) expect(neutralizeFormula(v)).toBe(v);
  });
});
