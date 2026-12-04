import { DateTime } from "luxon";
import { unzipSync, strFromU8 } from "fflate";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getActivity } from "@/modules/dashboard/activity";
import { buildBookingsExport, countBookingsExport } from "@/modules/exports/bookings-dataset";
import { runBookingsExport } from "@/modules/exports/service";
import { buildXlsx } from "@/modules/exports/xlsx";
import { AppError } from "@/lib/errors";
import { TZ, appRole, key, owner, resetDb } from "../support/fixtures";

const NOW = DateTime.fromISO("2030-03-20T12:00", { zone: TZ }).toJSDate(); // "ahora" del complejo
const actor = { type: "USER" as const, userId: null };
const loc = (date: string, hhmm = "00:00") => DateTime.fromISO(`${date}T${hhmm}`, { zone: TZ }).toJSDate();

beforeEach(resetDb);
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });

let seq = 0;
async function tenant(slug: string, nCourts = 2) {
  const t = await owner.tenant.create({ data: { slug, name: `Complejo ${slug}`, timezone: TZ }, select: { id: true, slug: true, name: true } });
  const courts: { id: string; name: string }[] = [];
  for (let i = 0; i < nCourts; i++) courts.push(await owner.court.create({ data: { tenantId: t.id, name: `Cancha ${i + 1}`, sport: i % 2 ? "FOOTBALL_5" : "PADEL" }, select: { id: true, name: true } }));
  const ctx = { tenantId: t.id, userId: null };
  return { ...t, ctx, courts, tenantInfo: { slug: t.slug, name: t.name, timezone: TZ, currency: "ARS" } };
}
type T = Awaited<ReturnType<typeof tenant>>;
async function booking(t: T, o: { courtId?: string; startsAt: Date; hours?: number; price?: number | null; status?: "CONFIRMED" | "COMPLETED" | "CANCELLED" | "PENDING" | "NO_SHOW" | "REJECTED"; name?: string; phone?: string | null; source?: "ONLINE" | "MANUAL"; createdAt?: Date; seriesId?: string; internal?: string; notes?: string; currency?: string }) {
  n(); const c = await owner.customer.upsert({ where: { tenantId_contactKey: { tenantId: t.id, contactKey: `c-${o.name ?? "x"}-${o.phone ?? "none"}` } }, update: {}, create: { tenantId: t.id, contactKey: `c-${o.name ?? "x"}-${o.phone ?? "none"}`, name: o.name ?? "Cliente", phone: o.phone === undefined ? "1155550000" : o.phone } });
  return owner.booking.create({
    data: {
      tenantId: t.id, courtId: o.courtId ?? t.courts[0]!.id, customerId: c.id, code: `X${String(seq).padStart(6, "0")}`, status: o.status ?? "CONFIRMED", source: o.source ?? "MANUAL",
      startsAt: o.startsAt, endsAt: new Date(o.startsAt.getTime() + (o.hours ?? 1) * 3600_000), durationMinutes: (o.hours ?? 1) * 60,
      priceAmount: o.price === undefined ? 4_000_000 : o.price, currency: o.currency ?? "ARS", customerName: o.name ?? "Cliente", customerPhone: o.phone === undefined ? "1155550000" : o.phone,
      idempotencyKey: `idem-${seq}-${Math.random()}`, createdAt: o.createdAt, internalNotes: o.internal, notes: o.notes, seriesId: o.seriesId,
      ...(o.status === "CANCELLED" ? { cancelledAt: new Date("2030-03-10T10:00:00Z"), cancelReason: "Lluvia" } : {}),
    },
  });
}
const n = () => { seq++; };
async function pay(t: T, bookingId: string, kind: "DEPOSIT" | "PAYMENT" | "REFUND", amount: number, paidAt?: Date, method: "CASH" | "TRANSFER" = "CASH") {
  await owner.bookingPayment.create({ data: { tenantId: t.id, bookingId, kind, method, amount, paidAt: paidAt ?? NOW, idempotencyKey: key("pay") } });
}
const MARCH = { periodo: "mes" as const };
const money = (xs: Record<string, { projected: number; realized: number; collected: number; due: number }>, cur = "ARS") => ({
  projected: xs[cur]!.projected / 100, realized: xs[cur]!.realized / 100, collected: xs[cur]!.collected / 100, due: xs[cur]!.due / 100,
});
const col = (r: Awaited<ReturnType<typeof buildBookingsExport>>, key: string) => {
  const i = r.bookings.columns.findIndex((c) => c.key === key);
  return r.bookings.rows.map((row) => row[i]);
};

describe("fixture obligatorio: seis turnos de $40.000 con seña verificada de $10.000", () => {
  it("proyectado 240.000 / cobrado 60.000 / pendiente 180.000 → uno finalizado y saldado → todo pagado, igual que el panel", async () => {
    const t = await tenant("fixture-seis");
    const bs = [];
    for (let i = 0; i < 6; i++) bs.push(await booking(t, { startsAt: loc(`2030-03-${String(22 + i).padStart(2, "0")}`, "19:00"), name: `Jugador ${i}`, phone: `1155550${i}00` }));
    for (const b of bs) await pay(t, b.id, "DEPOSIT", 1_000_000);

    const run = async (now = NOW) => {
      const ex = await buildBookingsExport(t.ctx, t.tenantInfo, { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31" }, { now });
      const panel = await getActivity(t.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, {}, now);
      return { ex, m: money(ex.byCurrency), panel };
    };
    let { ex, m, panel } = await run();
    expect(ex.total).toBe(6);
    expect(m).toEqual({ projected: 240000, realized: 0, collected: 60000, due: 180000 });
    expect(panel.totals.projected / 100).toBe(240000);
    expect(panel.totals.paid / 100).toBe(60000);
    expect(panel.totals.due / 100).toBe(180000);

    // un turno ya terminado (su hora de fin pasó): valor realizado 40.000
    const later = DateTime.fromISO("2030-03-22T21:00", { zone: TZ }).toJSDate();
    ({ ex, m, panel } = await run(later));
    expect(m.realized).toBe(40000);
    expect(panel.totals.finishedValue / 100).toBe(40000);

    // registrar su saldo: cobrado 90.000, pendiente 150.000
    await pay(t, bs[0]!.id, "PAYMENT", 3_000_000);
    ({ ex, m, panel } = await run(later));
    expect(m).toEqual({ projected: 240000, realized: 40000, collected: 90000, due: 150000 });
    expect(panel.totals.paid / 100).toBe(90000);
    expect(panel.totals.due / 100).toBe(150000);

    for (const b of bs.slice(1)) await pay(t, b.id, "PAYMENT", 3_000_000);
    ({ ex, m, panel } = await run(later));
    expect(m).toEqual({ projected: 240000, realized: 40000, collected: 240000, due: 0 });
    expect(panel.totals.paid / 100).toBe(240000);
    expect(panel.totals.due / 100).toBe(0);
    // el Excel generado y el CSV coinciden con el mismo dato
    expect(col(ex, "paid").reduce((a: number, v) => a + (v as number), 0)).toBe(240000);
    expect(col(ex, "due").every((v) => v === 0)).toBe(true);
  });
});

describe("contenido y exactitud", () => {
  it("una fila por reserva aunque tenga varios pagos; la hoja Pagos detalla y no duplica importes", async () => {
    const t = await tenant("pay");
    const b = await booking(t, { startsAt: loc("2030-03-25", "19:00"), price: 4_000_000 });
    await pay(t, b.id, "DEPOSIT", 1_000_000, loc("2030-02-27", "10:00"), "TRANSFER"); // fuera del mes
    await pay(t, b.id, "PAYMENT", 1_500_000);
    await pay(t, b.id, "REFUND", 500_000, NOW, "TRANSFER");
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    expect(ex.total).toBe(1);
    expect(col(ex, "deposit")).toEqual([10000]);
    expect(col(ex, "extra")).toEqual([10000]); // pagos 15.000 − devolución 5.000
    expect(col(ex, "refunds")).toEqual([5000]);
    expect(col(ex, "paid")).toEqual([20000]);
    expect(col(ex, "due")).toEqual([20000]);
    expect(col(ex, "methods")).toEqual(["Efectivo, Transferencia"]);
    const pagos = ex.workbook.tables.find((x) => x.name === "Pagos")!;
    expect(pagos.rows).toHaveLength(3);
    const signed = pagos.rows.reduce((a: number, r) => a + (r[5] as number), 0);
    expect(signed).toBe(20000);
  });

  it("incluye canchas archivadas, invitados y registrados, recurrentes, cancelados y precio histórico", async () => {
    const t = await tenant("mix");
    const u = await owner.user.create({ data: { email: "jug@example.com", name: "Jug" } });
    const ser = await owner.bookingSeries.create({ data: { tenantId: t.id, courtId: t.courts[0]!.id, customerId: (await owner.customer.create({ data: { tenantId: t.id, contactKey: "k1", name: "S" } })).id, weekday: 1, startMinute: 600, durationMinutes: 60, startsOn: new Date("2030-03-01"), endsOn: new Date("2030-04-01") } });
    const a = await booking(t, { startsAt: loc("2030-03-03", "10:00"), seriesId: ser.id });
    const b = await booking(t, { startsAt: loc("2030-03-04", "10:00"), courtId: t.courts[1]!.id, status: "CANCELLED", price: null });
    await owner.booking.update({ where: { id: a.id }, data: { playerUserId: u.id } });
    // cambio de tarifa posterior: la reserva conserva el precio con el que se creó
    await owner.court.update({ where: { id: t.courts[1]!.id }, data: { isActive: false, basePrice: 9_999_999 } });
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    expect(ex.total).toBe(2);
    expect(col(ex, "customerType")).toEqual(["Registrado", "Invitado"]);
    expect(col(ex, "recurring")).toEqual(["Sí", "No"]);
    expect(col(ex, "archived")).toEqual(["No", "Sí"]);
    expect(col(ex, "state")).toEqual(["Finalizada", "Cancelada"]);
    expect(col(ex, "price")).toEqual([40000, null]);
    const canc = ex.workbook.tables.find((x) => x.name === "Cancelaciones")!;
    expect(canc.rows).toHaveLength(1);
    expect(canc.rows[0]![9]).toBe("Lluvia");
    expect(b.id).toBeTruthy();
  });

  it("no expone notas ajenas al contrato ni datos de cobro: ninguna columna lleva tokens, snapshot o comprobantes", async () => {
    const t = await tenant("priv");
    await owner.booking.update({ where: { id: (await booking(t, { startsAt: loc("2030-03-03", "10:00") })).id }, data: { transferSnapshot: { cbu: "0000003100012345678901", alias: "SECRETO" }, paymentReference: "REF-SECRETA" } });
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    const all = JSON.stringify(ex.workbook);
    expect(all).not.toContain("SECRETO");
    expect(all).not.toContain("REF-SECRETA");
    expect(all).not.toContain("0000003100012345678901");
  });

  it("límites del período: [inicio, fin) en hora del complejo, medianoche y fin de mes", async () => {
    const t = await tenant("edge");
    await booking(t, { startsAt: loc("2030-03-01", "00:00"), name: "A" }); // primer instante del mes: entra
    await booking(t, { startsAt: loc("2030-02-28", "23:59"), name: "B", courtId: t.courts[1]!.id }); // fuera
    await booking(t, { startsAt: loc("2030-03-31", "23:30"), hours: 2, name: "C" }); // empieza en marzo y termina en abril: pertenece a marzo
    await booking(t, { startsAt: loc("2030-04-01", "00:00"), name: "D", courtId: t.courts[1]!.id }); // primer instante de abril: fuera
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31" }, { now: NOW });
    expect(col(ex, "customer")).toEqual(["A", "C"]);
    const hist = await buildBookingsExport(t.ctx, t.tenantInfo, { periodo: "historial" }, { now: NOW });
    expect(hist.total).toBe(4);
  });

  it("criterio por fecha de creación", async () => {
    const t = await tenant("crit");
    await booking(t, { startsAt: loc("2030-05-10", "10:00"), createdAt: loc("2030-03-05", "10:00"), name: "Futuro creado en marzo" });
    await booking(t, { startsAt: loc("2030-03-10", "10:00"), createdAt: loc("2030-01-05", "10:00"), name: "Turno marzo creado antes" });
    const turno = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    const creacion = await buildBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, criterio: "creacion" }, { now: NOW });
    expect(col(turno, "customer")).toEqual(["Turno marzo creado antes"]);
    expect(col(creacion, "customer")).toEqual(["Futuro creado en marzo"]);
  });

  it("filtros combinados: cancha, deporte, estado, pago y origen", async () => {
    const t = await tenant("flt");
    const [c1, c2] = t.courts;
    const x1 = await booking(t, { courtId: c1!.id, startsAt: loc("2030-03-03", "10:00"), name: "uno", source: "ONLINE" });
    await booking(t, { courtId: c1!.id, startsAt: loc("2030-03-04", "10:00"), name: "dos", status: "CANCELLED" });
    await booking(t, { courtId: c2!.id, startsAt: loc("2030-03-05", "10:00"), name: "tres" });
    await pay(t, x1.id, "DEPOSIT", 1_000_000);
    const f = async (x: object) => col(await buildBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, ...x }, { now: NOW }), "customer");
    expect(await f({ courtId: c1!.id })).toEqual(["uno", "dos"]);
    expect(await f({ sport: "FOOTBALL_5" })).toEqual(["tres"]);
    expect(await f({ status: "CANCELLED" })).toEqual(["dos"]);
    expect(await f({ pago: "DEPOSIT" })).toEqual(["uno"]);
    expect(await f({ origen: "ONLINE" })).toEqual(["uno"]);
    expect(await f({ courtId: c1!.id, status: "CONFIRMED", pago: "DEPOSIT", origen: "ONLINE", sport: "PADEL" })).toEqual(["uno"]);
    expect(await f({ courtId: c1!.id, sport: "FOOTBALL_5" })).toEqual([]);
  });

  it("cero filas: archivo válido solo con encabezados", async () => {
    const t = await tenant("zero");
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    expect(ex.total).toBe(0);
    const r = await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "csv" }, actor, NOW);
    expect(r.total).toBe(0);
    expect(new TextDecoder().decode(r.bytes).split("\r\n").filter(Boolean)).toHaveLength(1);
    expect(unzipSync(runX(ex))["xl/worksheets/sheet2.xml"]).toBeTruthy();
  });

  it("rangos inválidos o incompletos se rechazan", async () => {
    const t = await tenant("inv");
    const bad = [{ periodo: "rango" }, { periodo: "rango", desde: "2030-03-10", hasta: "2030-03-01" }, { periodo: "rango", desde: "2030-02-30", hasta: "2030-03-01" }, { periodo: "nope" }, { courtId: "no-uuid" }, { formato: "pdf" }];
    for (const b of bad) await expect(runBookingsExport(t.ctx, t.tenantInfo, b as never, actor, NOW), JSON.stringify(b)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("caracteres especiales y fórmulas maliciosas quedan como texto", async () => {
    const t = await tenant("inj");
    await booking(t, { startsAt: loc("2030-03-03", "10:00"), name: '=HYPERLINK("http://x","Click")', phone: "+54 11 5555-0000", internal: '@SUM(A1)\tañ"é;ü\n💥', notes: "  =1+1" });
    const r = await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "xlsx" }, actor, NOW);
    const files = unzipSync(r.bytes);
    for (const [name, data] of Object.entries(files)) if (name.startsWith("xl/worksheets/")) expect(strFromU8(data)).not.toContain("<f>");
    const sheet = strFromU8(files["xl/worksheets/sheet2.xml"]!);
    expect(sheet).toContain("&apos;=HYPERLINK".replace("&apos;", "'"));
    expect(sheet).toContain("+54 11 5555-0000"); // teléfono legítimo intacto
    const csv = (await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "csv" }, actor, NOW)).bytes;
    expect([...csv.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csv);
    expect(text).toContain('"\'=HYPERLINK(""http://x"",""Click"")"');
    expect(text).toContain('"+54 11 5555-0000"');
  });
});

function runX(ex: Awaited<ReturnType<typeof buildBookingsExport>>) { return buildXlsx(ex.workbook, { title: "t" }); }

describe("aislamiento, solo lectura, auditoría y concurrencia", () => {
  it("dos complejos con datos similares: cada exportación contiene únicamente lo suyo", async () => {
    const a = await tenant("iso-a"), b = await tenant("iso-b");
    await booking(a, { startsAt: loc("2030-03-03", "10:00"), name: "Mismo Nombre", phone: "1111" });
    await booking(b, { startsAt: loc("2030-03-03", "10:00"), name: "Mismo Nombre", phone: "1111" });
    await booking(b, { startsAt: loc("2030-03-04", "10:00"), name: "Solo B" });
    const ea = await buildBookingsExport(a.ctx, a.tenantInfo, MARCH, { now: NOW });
    const eb = await buildBookingsExport(b.ctx, b.tenantInfo, MARCH, { now: NOW });
    expect(ea.total).toBe(1);
    expect(eb.total).toBe(2);
    expect(JSON.stringify(ea.workbook)).not.toContain("Solo B");
    // un courtId de otro complejo no devuelve nada (ni lo filtra por error)
    const cross = await buildBookingsExport(a.ctx, a.tenantInfo, { ...MARCH, courtId: b.courts[0]!.id }, { now: NOW });
    expect(cross.total).toBe(0);
  });

  it("exportar no modifica reservas, pagos ni clientes", async () => {
    const t = await tenant("read-only");
    const b = await booking(t, { startsAt: loc("2030-03-03", "10:00") });
    await pay(t, b.id, "DEPOSIT", 1_000_000);
    const snap = async () => JSON.stringify([await owner.booking.findMany({ orderBy: { id: "asc" } }), await owner.bookingPayment.findMany({ orderBy: { id: "asc" } }), await owner.customer.findMany({ orderBy: { id: "asc" } })]);
    const before = await snap();
    await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "xlsx" }, actor, NOW);
    await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "csv" }, actor, NOW);
    expect(await snap()).toBe(before);
  });

  it("audita cada exportación (actor, filtros, formato, cantidad, resultado) sin datos personales", async () => {
    const t = await tenant("aud");
    const u = await owner.user.create({ data: { email: "o@example.com", name: "Dueño" } });
    await booking(t, { startsAt: loc("2030-03-03", "10:00"), name: "Persona Privada", phone: "1155559999" });
    await runBookingsExport(t.ctx, t.tenantInfo, { ...MARCH, formato: "xlsx" }, { type: "USER", userId: u.id }, NOW);
    await expect(runBookingsExport(t.ctx, t.tenantInfo, { periodo: "rango" } as never, { type: "USER", userId: u.id }, NOW)).rejects.toBeInstanceOf(AppError);
    const logs = await owner.auditLog.findMany({ where: { tenantId: t.id, action: "data.exported" }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ actorUserId: u.id, entityType: "export" });
    expect(logs[0]!.metadata).toMatchObject({ kind: "reservas", format: "xlsx", rows: 1, result: "ok", filters: { periodo: "mes", criterio: "turno" } });
    expect(logs[1]!.metadata).toMatchObject({ result: "error", error: "VALIDATION_ERROR" });
    const text = JSON.stringify(logs);
    expect(text).not.toContain("Persona Privada");
    expect(text).not.toContain("1155559999");
  });

  it("monedas distintas no se suman", async () => {
    const t = await tenant("cur");
    await booking(t, { startsAt: loc("2030-03-03", "10:00"), currency: "ARS", price: 1_000_000 });
    await booking(t, { startsAt: loc("2030-03-04", "10:00"), currency: "USD", price: 5_000 });
    const ex = await buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW });
    expect(ex.byCurrency.ARS!.projected).toBe(1_000_000);
    expect(ex.byCurrency.USD!.projected).toBe(5_000);
  });

  it("lectura consistente: una exportación concurrente con cobros en curso nunca ve estados mezclados", async () => {
    const t = await tenant("conc");
    const bs = [];
    for (let i = 0; i < 20; i++) bs.push(await booking(t, { startsAt: loc(`2030-03-${String(1 + (i % 10)).padStart(2, "0")}`, `${String(8 + Math.floor(i / 10) * 2).padStart(2, "0")}:00`), courtId: t.courts[i % 2]!.id, name: `J${i}`, phone: `11${i}` }));
    for (const b of bs) await pay(t, b.id, "DEPOSIT", 1_000_000);
    const writer = (async () => { for (const b of bs) await pay(t, b.id, "PAYMENT", 3_000_000); })();
    const exports = await Promise.all(Array.from({ length: 6 }, () => buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW })));
    await writer;
    for (const ex of exports) {
      const paid = col(ex, "paid") as number[];
      const sheetPaid = (ex.workbook.tables.find((x) => x.name === "Pagos")!.rows).reduce((a, r) => a + (r[5] as number), 0);
      // lo agregado por reserva coincide con el detalle de pagos DE LA MISMA FOTO
      expect(paid.reduce((a, v) => a + v, 0)).toBe(sheetPaid);
      expect(ex.byCurrency.ARS!.collected / 100).toBe(sheetPaid);
    }
  });

  it("tope de filas: error claro, sin truncar en silencio", async () => {
    const t = await tenant("cap");
    await booking(t, { startsAt: loc("2030-03-03", "10:00") });
    await booking(t, { startsAt: loc("2030-03-04", "10:00") });
    await expect(countBookingsExport(t.ctx, t.tenantInfo, MARCH, NOW)).resolves.toBe(2);
    await expect(buildBookingsExport(t.ctx, t.tenantInfo, MARCH, { now: NOW, cap: 1 })).rejects.toMatchObject({ code: "LIMIT_REACHED" });
  });
});
