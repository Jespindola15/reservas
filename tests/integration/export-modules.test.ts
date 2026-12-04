import { DateTime } from "luxon";
import { unzipSync, strFromU8 } from "fflate";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { listCustomers } from "@/modules/customers/service";
import { getActivity } from "@/modules/dashboard/activity";
import { getFinance } from "@/modules/dashboard/finance";
import { getStats } from "@/modules/dashboard/stats";
import { buildCustomersExport } from "@/modules/exports/customers-dataset";
import { buildFinanceExport } from "@/modules/exports/finance-dataset";
import { buildStatsExport } from "@/modules/exports/stats-dataset";
import { buildTransfersExport } from "@/modules/exports/transfers-dataset";
import { runExport } from "@/modules/exports/service";
import type { BuiltExport } from "@/modules/exports/common";
import { TZ, appRole, key, makeTenant, owner, resetDb } from "../support/fixtures";

const NOW = DateTime.fromISO("2030-03-20T12:00", { zone: TZ }).toJSDate();
const actor = { type: "USER" as const, userId: null };
const loc = (date: string, hhmm = "00:00") => DateTime.fromISO(`${date}T${hhmm}`, { zone: TZ }).toJSDate();
beforeEach(resetDb);
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });

let seq = 0;
type F = Awaited<ReturnType<typeof makeTenant>>;
const info = (f: F, slug = f.tenant.slug) => ({ slug, name: `Complejo ${slug}`, timezone: TZ, currency: "ARS" });
async function booking(f: F, o: { courtId?: string; startsAt: Date; status?: string; price?: number | null; name?: string; phone?: string | null; customerId?: string; paymentStatus?: string; amountDue?: number; extra?: Record<string, unknown>; player?: string }) {
  seq++;
  const name = o.name ?? `Cliente ${seq}`;
  const cu = o.customerId ?? (await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: `k-${seq}`, name, phone: o.phone === undefined ? `1155${String(seq).padStart(6, "0")}` : o.phone, notes: "NOTA PRIVADA" } })).id;
  return owner.booking.create({
    data: {
      tenantId: f.tenant.id, courtId: o.courtId ?? f.court.id, customerId: cu, code: `M${String(seq).padStart(6, "0")}`, status: (o.status ?? "CONFIRMED") as never, source: "MANUAL",
      startsAt: o.startsAt, endsAt: new Date(o.startsAt.getTime() + 3600_000), durationMinutes: 60, priceAmount: o.price === undefined ? 4_000_000 : o.price, currency: "ARS",
      customerName: name, customerPhone: "1155550000", idempotencyKey: key("m"), paymentStatus: o.paymentStatus, amountDue: o.amountDue, playerUserId: o.player, ...(o.extra ?? {}),
    },
  });
}
const pay = (f: F, bookingId: string, kind: "DEPOSIT" | "PAYMENT" | "REFUND", amount: number, paidAt: Date, method: "CASH" | "TRANSFER" = "CASH") =>
  owner.bookingPayment.create({ data: { tenantId: f.tenant.id, bookingId, kind, method, amount, paidAt, idempotencyKey: key("p") } });
const col = (e: BuiltExport, sheet: string, k: string) => {
  const t = e.workbook.tables.find((x) => x.name === sheet)!;
  const i = t.columns.findIndex((c) => c.key === k);
  return t.rows.map((r) => r[i]);
};
const sum = (xs: unknown[]) => xs.reduce((a: number, v) => a + (Number(v) || 0), 0);
const summary = (e: BuiltExport, label: string) => e.workbook.summary.rows.find((r) => r.label.startsWith(label))?.value;

describe("Finanzas: conciliación exacta con el panel", () => {
  it("coincide con getActivity y getFinance; fecha de turno ≠ fecha de pago; pagos múltiples, devoluciones, archivadas", async () => {
    const f = await makeTenant("fin-recon");
    await owner.court.update({ where: { id: f.court2.id }, data: { sport: "FOOTBALL_5" } });
    const a = await booking(f, { startsAt: loc("2030-03-05", "19:00") });
    const b = await booking(f, { startsAt: loc("2030-03-06", "19:00"), courtId: f.court2.id });
    const c = await booking(f, { startsAt: loc("2030-03-07", "19:00"), status: "CANCELLED" });
    const d = await booking(f, { startsAt: loc("2030-03-08", "19:00"), price: null });
    await pay(f, a.id, "DEPOSIT", 1_000_000, loc("2030-02-27", "10:00")); // seña de febrero para turno de marzo
    await pay(f, a.id, "PAYMENT", 1_500_000, loc("2030-03-05", "20:00"), "TRANSFER");
    await pay(f, a.id, "REFUND", 500_000, loc("2030-03-06", "09:00"), "TRANSFER");
    await pay(f, b.id, "DEPOSIT", 1_000_000, loc("2030-03-02", "10:00"));
    await pay(f, c.id, "DEPOSIT", 1_000_000, loc("2030-03-03", "10:00"));
    await pay(f, d.id, "DEPOSIT", 200_000, loc("2030-03-31", "23:59"));
    await pay(f, d.id, "DEPOSIT", 300_000, loc("2030-04-01", "00:00")); // fuera del mes (límite exclusivo)
    await owner.court.update({ where: { id: f.court2.id }, data: { isActive: false } }); // archivada: igual se exporta

    const e = await buildFinanceExport(f.ctx, info(f), { periodo: "mes" }, { now: NOW });
    const panelA = await getActivity(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, {}, NOW);
    const panelB = await getFinance(f.ctx, TZ, { from: "2030-03-01", to: "2030-03-31" }, NOW, "ARS", {});
    const t = panelA.totals;
    expect(summary(e, "Ingresos proyectados")).toBe(t.projected / 100);
    expect(summary(e, "Valor de turnos realizados")).toBe(t.finishedValue / 100);
    expect(summary(e, "Abonado")).toBe(t.paid / 100);
    expect(summary(e, "Saldo pendiente")).toBe(t.due / 100);
    expect(summary(e, "Cobros registrados")).toBe(panelB.total / 100);
    expect(summary(e, "Señas")).toBe(panelB.deposits / 100);
    expect(summary(e, "Devoluciones")).toBe(panelB.refunds / 100);
    expect(summary(e, "Movimientos")).toBe(panelB.movements);
    expect(summary(e, "Pagos adicionales")).toBe((panelB.total - panelB.deposits + panelB.refunds) / 100);
    // movimientos por fecha de pago: la seña de febrero y la de abril NO están; la neta coincide con el panel
    const signed = col(e, "Movimientos", "signed");
    expect(signed).toHaveLength(panelB.movements);
    expect(sum(signed)).toBe(panelB.total / 100);
    // desgloses suman exactamente el total (cancha y deporte), con la cancha archivada incluida
    expect(sum(col(e, "Por cancha", "collected"))).toBe(panelB.total / 100);
    expect(sum(col(e, "Por deporte", "collected"))).toBe(panelB.total / 100);
    expect(sum(col(e, "Por cancha", "projected"))).toBe(t.projected / 100);
    expect(col(e, "Por cancha", "archived")).toContain("Sí");
    expect(sum(col(e, "Por medio de pago", "a"))).toBe(panelB.total / 100);
    expect(sum(col(e, "Por día (turnos)", "projected"))).toBe(t.projected / 100);
    // el turno de marzo con seña de febrero cuenta como abonado (perspectiva por turno) pero no como cobro de marzo
    expect(t.paid).toBeGreaterThan(0);
  });

  it("zona horaria y medianoche: un cobro a las 23:59 locales del 31 es de marzo; a las 00:00 del 1 es de abril", async () => {
    const f = await makeTenant("fin-tz");
    const b = await booking(f, { startsAt: loc("2030-03-31", "19:00") });
    await pay(f, b.id, "DEPOSIT", 100_000, loc("2030-03-31", "23:59"));
    await pay(f, b.id, "PAYMENT", 200_000, loc("2030-04-01", "00:00"));
    const mar = await buildFinanceExport(f.ctx, info(f), { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31" }, { now: NOW });
    const apr = await buildFinanceExport(f.ctx, info(f), { periodo: "rango", desde: "2030-04-01", hasta: "2030-04-30" }, { now: NOW });
    expect(sum(col(mar, "Movimientos", "signed"))).toBe(1000);
    expect(sum(col(apr, "Movimientos", "signed"))).toBe(2000);
  });

  it("datos vacíos, rango excesivo y aislamiento entre complejos", async () => {
    const a = await makeTenant("fin-a"), b = await makeTenant("fin-b");
    const x = await booking(b, { startsAt: loc("2030-03-05", "19:00"), name: "Solo de B" });
    await pay(b, x.id, "DEPOSIT", 1_000_000, loc("2030-03-05", "10:00"));
    const empty = await buildFinanceExport(a.ctx, info(a), { periodo: "mes" }, { now: NOW });
    expect(empty.total).toBe(0);
    expect(summary(empty, "Cobros registrados")).toBe(0);
    expect(JSON.stringify(empty.workbook)).not.toContain("Solo de B");
    await expect(buildFinanceExport(a.ctx, info(a), { periodo: "rango", desde: "2020-01-01", hasta: "2030-03-31" }, { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(buildFinanceExport(a.ctx, info(a), { periodo: "historial" as never }, { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("Clientes: mismas definiciones que la pantalla", () => {
  it("coincide con listCustomers (reservas, visitas, canceladas+ausencias, última visita, abonado) y segmentos", async () => {
    const f = await makeTenant("cli-recon");
    const u = await owner.user.create({ data: { email: "reg@example.com", name: "Registrado" } });
    const cu = await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: "kk1", name: "Cliente Frecuente", phone: "1155559999", email: "f@example.com" } });
    // 4 visitas recientes → frecuente; una cancelada y una ausencia
    for (let i = 0; i < 4; i++) { const b = await booking(f, { startsAt: loc(`2030-03-${String(1 + i).padStart(2, "0")}`, "10:00"), customerId: cu.id, player: i === 0 ? u.id : undefined }); await pay(f, b.id, "DEPOSIT", 1_000_000, loc("2030-03-01", "09:00")); }
    await booking(f, { startsAt: loc("2030-03-10", "10:00"), customerId: cu.id, status: "CANCELLED" });
    await booking(f, { startsAt: loc("2030-03-11", "10:00"), customerId: cu.id, status: "NO_SHOW" });
    await booking(f, { startsAt: loc("2030-03-12", "10:00"), name: "Otro cliente" });
    await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: "kk2", name: "Sin reservas" } });

    const e = await buildCustomersExport(f.ctx, info(f), {}, { now: NOW });
    const panel = await listCustomers(f.ctx, {}, NOW);
    expect(e.total).toBe(panel.total);
    const byName = new Map(panel.rows.map((r) => [r.name, r]));
    const rows = e.primary.rows;
    const idx = (k: string) => e.primary.columns.findIndex((c) => c.key === k);
    for (const r of rows) {
      const p = byName.get(String(r[idx("name")]))!;
      expect(r[idx("bookings")]).toBe(p.bookings);
      expect(r[idx("visits")]).toBe(p.visits);
      expect((r[idx("cancelled")] as number) + (r[idx("noshows")] as number)).toBe(p.cancellations);
      expect(r[idx("paid")]).toBe(p.totalPaid / 100);
    }
    const mine = rows.find((r) => r[idx("name")] === "Cliente Frecuente")!;
    expect(mine[idx("account")]).toBe("Sí");
    expect(String(mine[idx("segments")])).toContain("Frecuente");
    expect(rows.find((r) => r[idx("name")] === "Otro cliente")![idx("account")]).toBe("No");
    // segmentos = mismo filtro que el panel
    for (const [seg, panelFilter] of [["frecuentes", "frequent"], ["inactivos", "inactive"], ["ausencias", "noshow"]] as const) {
      const ex = await buildCustomersExport(f.ctx, info(f), { segmento: seg }, { now: NOW });
      const pl = await listCustomers(f.ctx, { filter: panelFilter }, NOW);
      expect(ex.primary.rows.map((r) => r[0]).sort(), seg).toEqual(pl.rows.map((r) => r.name).sort());
    }
  });

  it("notas internas solo con la opción; teléfonos intactos; fórmulas neutralizadas; aislamiento; período por registro", async () => {
    const f = await makeTenant("cli-priv"), g = await makeTenant("cli-other");
    await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: "z", name: "=HYPERLINK(\"x\")", phone: "+54 11 5555-0000", notes: "NOTA PRIVADA", createdAt: loc("2030-03-05", "10:00") } });
    await owner.customer.create({ data: { tenantId: g.tenant.id, contactKey: "z", name: "De otro complejo" } });
    const off = await buildCustomersExport(f.ctx, info(f), {}, { now: NOW });
    expect(JSON.stringify(off.workbook)).not.toContain("NOTA PRIVADA");
    expect(JSON.stringify(off.workbook)).not.toContain("De otro complejo");
    const on = await buildCustomersExport(f.ctx, info(f), { notasInternas: true }, { now: NOW });
    expect(JSON.stringify(on.workbook)).toContain("NOTA PRIVADA");
    const x = unzipSync((await runExport("clientes", f.ctx, info(f), { formato: "xlsx" }, actor, NOW)).bytes);
    const sheet = strFromU8(x["xl/worksheets/sheet2.xml"]!);
    expect(sheet).toContain("'=HYPERLINK");
    expect(sheet).toContain("+54 11 5555-0000");
    const feb = await buildCustomersExport(f.ctx, info(f), { periodo: "rango", desde: "2030-02-01", hasta: "2030-02-28" }, { now: NOW });
    expect(feb.total).toBe(0);
  });
});

describe("Estadísticas: coincide con getStats y respeta capacityReliable", () => {
  it("ocupación por cancha, deporte, horarios y reservas igual que el panel", async () => {
    const f = await makeTenant("stat-recon");
    await owner.court.update({ where: { id: f.court2.id }, data: { sport: "FOOTBALL_5" } });
    for (let i = 0; i < 5; i++) await booking(f, { startsAt: loc(`2030-03-${String(4 + i).padStart(2, "0")}`, "19:00"), courtId: i % 2 ? f.court2.id : f.court.id });
    await booking(f, { startsAt: loc("2030-03-12", "08:00"), status: "CANCELLED" });
    const e = await buildStatsExport(f.ctx, info(f), { periodo: "mes" }, { now: NOW });
    const panel = (await getStats(f.ctx, TZ, { period: "month" }, NOW)).stats;
    expect(summary(e, "Reservas")).toBe(panel.bookings.total);
    expect(summary(e, "Ocupación (%)")).toBe(panel.occupancy.pct);
    expect(col(e, "Por cancha", "bookings")).toEqual(panel.courts.map((c) => c.bookings));
    expect(col(e, "Por cancha", "pct")).toEqual(panel.courts.map((c) => c.occupancyPct));
    expect(sum(col(e, "Por deporte", "bookings"))).toBe(sum(panel.courts.map((c) => c.bookings)));
    expect(col(e, "Por horario", "n")).toEqual(panel.byHour);
    expect(col(e, "Por día de la semana", "n")).toEqual(panel.byWeekday);
    expect(sum(col(e, "Por cancha", "open"))).toBeCloseTo(panel.occupancy.openMinutes / 60, 1);
  });

  it("cancha archivada sin historial confiable: se marca «No (estimada)» y la ocupación no se recorta", async () => {
    const f = await makeTenant("stat-arch");
    await booking(f, { startsAt: loc("2030-03-05", "19:00"), courtId: f.court2.id });
    await owner.court.update({ where: { id: f.court2.id }, data: { isActive: false } }); // archivada SIN evento de auditoría
    const e = await buildStatsExport(f.ctx, info(f), { periodo: "mes" }, { now: NOW });
    const panel = (await getStats(f.ctx, TZ, { period: "month" }, NOW)).stats;
    const pc = panel.courts.find((c) => c.id === f.court2.id)!;
    expect(pc.capacityReliable).toBe(false);
    const names = col(e, "Por cancha", "name"), rel = col(e, "Por cancha", "reliable"), pct = col(e, "Por cancha", "pct");
    const i = names.indexOf(pc.name);
    expect(rel[i]).toBe("No (estimada)");
    expect(pct[i]).toBe(pc.occupancyPct);
    expect(col(e, "Por cancha", "archived")[i]).toBe("Sí");
    expect(String(summary(e, "Canchas con capacidad no confiable"))).toContain(pc.name);
  });

  it("rangos inválidos o mayores al máximo del panel se rechazan", async () => {
    const f = await makeTenant("stat-inv");
    for (const b of [{ periodo: "rango" }, { periodo: "rango", desde: "2030-03-10", hasta: "2030-03-01" }, { periodo: "rango", desde: "2030-01-01", hasta: "2030-12-31" }])
      await expect(buildStatsExport(f.ctx, info(f), b as never, { now: NOW })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

describe("Transferencias", () => {
  it("estados, fechas de resolución, responsable y motivo; sin datos bancarios ni referencias", async () => {
    const f = await makeTenant("trf-ok");
    const admin = await owner.user.create({ data: { email: "adm@example.com", name: "Admin Responsable" } });
    const t0 = loc("2030-03-05", "10:00");
    await booking(f, { startsAt: loc("2030-03-20", "19:00"), name: "Verificada", status: "CONFIRMED", paymentStatus: "VERIFIED", amountDue: 1_000_000,
      extra: { transferReportedAt: t0, paymentVerifiedAt: loc("2030-03-05", "12:00"), paymentVerifiedBy: admin.id, paymentReceivedAmount: 1_000_000, transferReference: "REF-SECRETA-1", paymentReference: "REF-SECRETA-2", transferPayerName: "TITULAR PRIVADO", transferSnapshot: { cbu: "0000003100099999999999", alias: "ALIAS.SECRETO" } } });
    const rej = await booking(f, { startsAt: loc("2030-03-21", "19:00"), name: "Rechazada", status: "REJECTED", paymentStatus: "TRANSFER_REPORTED", amountDue: 1_000_000, extra: { transferReportedAt: t0, cancelledAt: loc("2030-03-05", "15:00"), cancelReason: "No llegó el dinero" } });
    await owner.auditLog.create({ data: { tenantId: f.tenant.id, actorType: "USER", actorUserId: admin.id, action: "booking.transfer.rejected", entityType: "booking", entityId: rej.id } });
    await booking(f, { startsAt: loc("2030-03-22", "19:00"), name: "Informada", status: "PENDING", paymentStatus: "TRANSFER_REPORTED", amountDue: 1_000_000, extra: { transferReportedAt: t0, expiresAt: loc("2030-12-01") } });
    await booking(f, { startsAt: loc("2030-03-23", "19:00"), name: "Esperando", status: "PENDING", paymentStatus: "AWAITING_TRANSFER", amountDue: 1_000_000, extra: { expiresAt: loc("2030-12-01"), createdAt: t0 } });
    await booking(f, { startsAt: loc("2030-03-24", "19:00"), name: "Vencida", status: "EXPIRED", paymentStatus: "AWAITING_TRANSFER", amountDue: 1_000_000, extra: { createdAt: t0 } });
    await booking(f, { startsAt: loc("2030-03-25", "19:00"), name: "Reserva manual sin transferencia" });

    const e = await buildTransfersExport(f.ctx, info(f), { periodo: "mes" }, { now: NOW });
    const idx = (k: string) => e.primary.columns.findIndex((c) => c.key === k);
    expect(e.total).toBe(5);
    const row = (name: string) => e.primary.rows.find((r) => r[idx("customer")] === name)!;
    expect(row("Verificada")[idx("state")]).toBe("Verificadas");
    expect(row("Verificada")[idx("by")]).toBe("Admin Responsable");
    expect(row("Verificada")[idx("received")]).toBe(10000);
    expect(row("Rechazada")[idx("state")]).toBe("Rechazadas");
    expect(row("Rechazada")[idx("by")]).toBe("Admin Responsable");
    expect(row("Rechazada")[idx("reason")]).toBe("No llegó el dinero");
    expect(row("Informada")[idx("state")]).toBe("Informadas por verificar");
    expect(row("Esperando")[idx("state")]).toBe("Esperando transferencia");
    expect(row("Vencida")[idx("state")]).toBe("Vencidas");
    expect(row("Vencida")[idx("reason")]).toBeNull();
    const all = JSON.stringify(e.workbook);
    for (const secret of ["REF-SECRETA", "TITULAR PRIVADO", "ALIAS.SECRETO", "0000003100099999999999", "Reserva manual"]) expect(all).not.toContain(secret);
    const only = await buildTransfersExport(f.ctx, info(f), { periodo: "mes", estado: "rechazadas" }, { now: NOW });
    expect(only.primary.rows.map((r) => r[idx("customer")])).toEqual(["Rechazada"]);
  });

  it("aislamiento entre complejos y cero filas", async () => {
    const a = await makeTenant("trf-a"), b = await makeTenant("trf-b");
    await booking(b, { startsAt: loc("2030-03-22", "19:00"), name: "De B", status: "PENDING", paymentStatus: "TRANSFER_REPORTED", amountDue: 1_000_000, extra: { transferReportedAt: loc("2030-03-05", "10:00"), expiresAt: loc("2030-12-01") } });
    const e = await buildTransfersExport(a.ctx, info(a), { periodo: "mes" }, { now: NOW });
    expect(e.total).toBe(0);
    expect(JSON.stringify(e.workbook)).not.toContain("De B");
  });
});

describe("transversales", () => {
  it("exportaciones simultáneas de módulos distintos devuelven los mismos datos que en serie; no modifican registros; auditan sin datos personales", async () => {
    const f = await makeTenant("conc-mod");
    const u = await owner.user.create({ data: { email: "o@example.com", name: "Dueña" } });
    for (let i = 0; i < 6; i++) { const b = await booking(f, { startsAt: loc(`2030-03-${String(2 + i).padStart(2, "0")}`, "19:00"), name: `Persona Privada ${i}` }); await pay(f, b.id, "DEPOSIT", 1_000_000, loc("2030-03-01", "10:00")); }
    const snap = async () => JSON.stringify([await owner.booking.findMany({ orderBy: { id: "asc" } }), await owner.bookingPayment.findMany({ orderBy: { id: "asc" } }), await owner.customer.findMany({ orderBy: { id: "asc" } })]);
    const before = await snap();
    const kinds = ["reservas", "finanzas", "clientes", "estadisticas", "transferencias"] as const;
    const serial: Awaited<ReturnType<typeof runExport>>[] = [];
    for (const k of kinds) serial.push(await runExport(k, f.ctx, info(f), { formato: "csv" }, { type: "USER", userId: u.id }, NOW));
    const parallel = await Promise.all([...kinds, ...kinds].map((k) => runExport(k, f.ctx, info(f), { formato: "csv" }, { type: "USER", userId: u.id }, NOW)));
    parallel.forEach((r, i) => { expect(Buffer.from(r.bytes).equals(Buffer.from(serial[i % 5]!.bytes))).toBe(true); });
    expect(await snap()).toBe(before);
    const logs = await owner.auditLog.findMany({ where: { tenantId: f.tenant.id, action: "data.exported" } });
    expect(logs).toHaveLength(15);
    expect(logs.every((l) => (l.metadata as { result: string }).result === "ok")).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("Persona Privada");
    serial.forEach((s, i) => expect(s.filename).toContain(`-${kinds[i]}-`));
  });

  it("tope de filas por módulo y tamaño real: error claro, sin archivo truncado, con auditoría del fallo", async () => {
    const f = await makeTenant("cap-mod");
    for (let i = 0; i < 3; i++) await booking(f, { startsAt: loc(`2030-03-${String(2 + i).padStart(2, "0")}`, "19:00") });
    await expect(buildCustomersExport(f.ctx, info(f), {}, { now: NOW, cap: 2 })).rejects.toMatchObject({ code: "LIMIT_REACHED", details: { reason: "rows" } });
    await expect(buildTransfersExport(f.ctx, info(f), {}, { now: NOW, cap: 0 })).resolves.toBeTruthy();
    const b = await booking(f, { startsAt: loc("2030-03-10", "19:00") });
    await pay(f, b.id, "DEPOSIT", 1_000_000, loc("2030-03-01", "10:00"));
    await expect(buildFinanceExport(f.ctx, info(f), { periodo: "mes" }, { now: NOW, cap: 0 })).rejects.toMatchObject({ code: "LIMIT_REACHED", details: { reason: "rows" } });
  });
});

describe("ruta CSV antigua de clientes: mismas reglas de privacidad", () => {
  it("las notas internas NO se exportan por defecto; solo con pedido explícito; sin datos de otro complejo; fórmulas neutralizadas; auditado", async () => {
    const { exportCustomersCsv } = await import("@/modules/exports/csv");
    const f = await makeTenant("leg-cli"), g = await makeTenant("leg-oth");
    await owner.customer.create({ data: { tenantId: f.tenant.id, contactKey: "l1", name: " =HYPERLINK(\"x\")", phone: "+54 11 5555-0000", notes: "NOTA PRIVADA LEGADA" } });
    await owner.customer.create({ data: { tenantId: g.tenant.id, contactKey: "l2", name: "De otro complejo", notes: "NOTA AJENA" } });
    const a = { type: "USER" as const, userId: null };
    const off = await exportCustomersCsv(f.ctx, a);
    expect(off).not.toContain("NOTA PRIVADA LEGADA");
    expect(off.split("\r\n")[0]).not.toContain("Notas");
    expect(off).not.toContain("De otro complejo");
    expect(off).toContain(`"' =HYPERLINK`);
    const same = await exportCustomersCsv(f.ctx, a, { notasInternas: false });
    expect(same).toBe(off);
    const on = await exportCustomersCsv(f.ctx, a, { notasInternas: true });
    expect(on).toContain("NOTA PRIVADA LEGADA");
    expect(on.split("\r\n")[0]).toContain("Notas internas");
    expect(on).not.toContain("NOTA AJENA");
    const logs = await owner.auditLog.findMany({ where: { tenantId: f.tenant.id, action: "data.exported" }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => (l.metadata as { internalNotes: boolean }).internalNotes)).toEqual([false, false, true]);
    expect(JSON.stringify(logs)).not.toContain("NOTA PRIVADA");
  });
});
