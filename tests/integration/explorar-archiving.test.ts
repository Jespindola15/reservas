import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { availabilityForDate, catalogFilterSchema, filterCatalog, loadCatalog } from "@/modules/marketplace/catalog";
import { setCourtActive } from "@/modules/courts/service";
import { DAY, NOW, appRole, makeTenant, owner, resetDb, type Fixture } from "../support/fixtures";

const admin = { type: "USER" as const, userId: null };
let a: Fixture;
let b: Fixture;
beforeEach(async () => {
  await resetDb();
  a = await makeTenant("expl-a"); // 2 canchas de PADEL
  b = await makeTenant("expl-b");
  await owner.court.update({ where: { id: a.court2.id }, data: { sport: "FOOTBALL_5", covered: true } });
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});
const entry = async (slug: string) => (await loadCatalog()).find((c) => c.slug === slug);

describe("Explorar: indicadores, filtros y disponibilidad ante el archivado de una cancha", () => {
  it("la cancha archivada deja de contar en deportes, cantidad, techada y filtros, y vuelve al restaurarla", async () => {
    let e = (await entry("expl-a"))!;
    expect(e.courtCount).toBe(2);
    expect(e.sports.sort()).toEqual(["FOOTBALL_5", "PADEL"]);
    expect(e.hasCovered).toBe(true);
    const f = (q: Record<string, string>) => catalogFilterSchema.parse(q);
    let all = await loadCatalog();
    expect(filterCatalog(all, f({ deporte: "futbol" })).map((c) => c.slug)).toEqual(["expl-a"]);
    expect(filterCatalog(all, f({ techada: "1" })).map((c) => c.slug)).toEqual(["expl-a"]);

    await setCourtActive(a.ctx, a.court2.id, false, admin); // archiva el fútbol techado
    e = (await entry("expl-a"))!;
    expect(e.courtCount).toBe(1);
    expect(e.sports).toEqual(["PADEL"]);
    expect(e.hasCovered).toBe(false);
    all = await loadCatalog();
    expect(filterCatalog(all, f({ deporte: "futbol" }))).toEqual([]);
    expect(filterCatalog(all, f({ techada: "1" }))).toEqual([]);
    expect(filterCatalog(all, f({ deporte: "padel" })).map((c) => c.slug).sort()).toEqual(["expl-a", "expl-b"]);

    await setCourtActive(a.ctx, a.court2.id, true, admin); // restaura
    e = (await entry("expl-a"))!;
    expect(e).toMatchObject({ courtCount: 2, hasCovered: true });
    expect(filterCatalog(await loadCatalog(), f({ deporte: "futbol" })).map((c) => c.slug)).toEqual(["expl-a"]);
  });

  it("los turnos libres del complejo no incluyen los de la cancha archivada; otros complejos no cambian", async () => {
    const free = async (id: string) => (await availabilityForDate([{ id }], DAY, 24, NOW)).get(id) ?? 0;
    const both = await free(a.tenant.id);
    const bBefore = await free(b.tenant.id);
    expect(both).toBeGreaterThan(0);
    await setCourtActive(a.ctx, a.court2.id, false, admin);
    const one = await free(a.tenant.id);
    expect(one).toBe(both / 2); // las dos canchas son idénticas: queda exactamente la mitad
    expect(await free(b.tenant.id)).toBe(bBefore);
    await setCourtActive(a.ctx, a.court.id, false, admin); // sin canchas activas: sin turnos y fuera del catálogo
    expect(await free(a.tenant.id)).toBe(0);
    expect(await entry("expl-a")).toBeUndefined();
    await setCourtActive(a.ctx, a.court.id, true, admin);
    await setCourtActive(a.ctx, a.court2.id, true, admin);
    expect(await free(a.tenant.id)).toBe(both);
  });
});
