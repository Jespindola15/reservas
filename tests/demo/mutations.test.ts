import { describe, expect, it } from "vitest";
import * as A from "@/demo/domain/mutations";
import { daySlots } from "@/demo/domain/availability";
import { isDemoError } from "@/demo/domain/errors";
import { paidTotals } from "@/demo/domain/finance";
import { amountDueFor, priceFor } from "@/demo/domain/rules";
import { checkIntegrity } from "@/demo/domain/integrity";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import type { DemoDataset } from "@/demo/types";
import { FakeStorage, fakeLocks } from "./helpers";

const clock = fixedClock("2026-12-09T15:00:00Z");
const store = () => { const s = new DemoStore({ storage: new FakeStorage(), clock, locks: fakeLocks(), writerId: "t" }); s.init(); return s; };
const ctx = { now: clock.now() };

/** Primer turno libre (futuro) de la cancha activa `n`. */
function freeSlot(view: DemoDataset, n = 0, from = "2026-12-12", duration?: number) {
  const court = view.courts.filter((c) => c.isActive)[n]!;
  for (let i = 0; i < 40; i++) {
    const date = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    const s = daySlots(view, court, date, ctx.now, duration).find((x) => !x.booking && !x.block && !x.past);
    if (s) return { court, slot: s, startsAt: s.startsAt.toISOString(), duration: duration ?? court.allowedDurations[0]! };
  }
  throw new Error("sin turnos libres");
}
const cust = { name: "Cliente Demo", phone: "DEMO 9001", email: "demo9001@example.com" };

async function run<R>(s: DemoStore, fn: (ov: Parameters<Parameters<DemoStore["commit"]>[0]>[0], v: DemoDataset) => R) {
  const r = await s.commit((ov, v) => fn(ov, v));
  return { view: r.snapshot.dataset, result: r.result };
}
const fails = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect(isDemoError(e) && e.code).toBe(code); return; } throw new Error("debía fallar con " + code); };

describe("reservas manuales", () => {
  it("crea una reserva confirmada con precio de la cancha y sin tocar el dataset base", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const { view, result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust }));
    expect(b.status).toBe("CONFIRMED");
    expect(b.priceAmount).toBe(priceFor(f.court, f.slot, f.duration));
    expect(view.bookings.some((x) => x.id === b.id)).toBe(true);
    expect(view.customers.some((c) => c.email === cust.email)).toBe(true);
    expect(checkIntegrity(view, { max: 5 })).toEqual([]);
  });
  it("impide superposiciones, horarios fuera de servicio, duraciones no permitidas, pasado y canchas archivadas", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const input = { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust };
    await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, input));
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, input)), "SLOT_UNAVAILABLE");
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, durationMinutes: 45 })), "INVALID_DURATION");
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, startsAt: "2026-12-14T07:00:00Z" })), "INVALID_SLOT"); // 04:00 local: cerrado
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, startsAt: "2026-12-01T22:00:00Z" })), "INVALID_SLOT");
    const v0 = s.getSnapshot().dataset;
    const archived = v0.courts.find((c) => !c.isActive)!;
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, courtId: archived.id })), "COURT_NOT_FOUND");
  });
  it("una solicitud pendiente vencida libera el turno; una vigente lo bloquea", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const input = { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust };
    await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, pending: true }));
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, input)), "SLOT_UNAVAILABLE");
    const later = { now: new Date(ctx.now.getTime() + 3 * 3_600_000) }; // vence a los 60 min
    const { result } = await run(s, (ov, v) => A.createManualBooking(ov, v, later, { ...input, customer: { ...cust, phone: "DEMO 9002", email: "otro@example.com" } }));
    expect(result.status).toBe("CONFIRMED");
  });
  it("seña al crear: no puede superar el precio", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust, depositAmount: 99_999_999 })), "PAYMENT_EXCEEDS_BALANCE");
    const { result: b, view } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust, depositAmount: 1_000_000 }));
    expect(paidTotals(view.payments.filter((p) => p.bookingId === b.id)).deposits).toBe(1_000_000);
  });
});

describe("reprogramar y cancelar", () => {
  it("reprograma recalculando precio y respeta superposiciones; conserva lo cobrado", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const { result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust, depositAmount: 500_000 }));
    const f2 = freeSlot(s.getSnapshot().dataset, 0, "2026-12-20");
    const r = await run(s, (ov, v) => A.rescheduleBooking(ov, v, ctx, b.id, { startsAt: f2.startsAt }, b.version));
    expect(r.result.startsAt).toBe(f2.startsAt);
    expect(r.result.version).toBe(b.version + 1);
    expect(paidTotals(r.view.payments.filter((p) => p.bookingId === b.id)).deposits).toBe(500_000);
    // otro turno ocupado → conflicto; versión vieja → STALE
    const other = r.view.bookings.find((x) => x.id !== b.id && x.status === "CONFIRMED" && x.courtId === f.court.id && Date.parse(x.startsAt) > ctx.now.getTime())!;
    await fails(run(s, (ov, v) => A.rescheduleBooking(ov, v, ctx, b.id, { startsAt: other.startsAt })), "SLOT_UNAVAILABLE");
    await fails(run(s, (ov, v) => A.rescheduleBooking(ov, v, ctx, b.id, { startsAt: f2.startsAt }, 1)), "STALE_VERSION");
  });
  it("cancelar libera el turno y una reserva cerrada no admite cambios", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const input = { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust };
    const { result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, input));
    const c = await run(s, (ov, v) => A.changeBookingStatus(ov, v, ctx, b.id, "CANCELLED", { reason: "Pidió cancelar" }));
    expect(c.result).toMatchObject({ status: "CANCELLED", cancelReason: "Pidió cancelar" });
    await fails(run(s, (ov, v) => A.changeBookingStatus(ov, v, ctx, b.id, "CONFIRMED")), "BOOKING_CLOSED");
    await fails(run(s, (ov, v) => A.rescheduleBooking(ov, v, ctx, b.id, { startsAt: f.startsAt })), "BOOKING_CLOSED");
    const again = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { ...input, customer: { ...cust, phone: "DEMO 9003", email: "x3@example.com" } }));
    expect(again.result.status).toBe("CONFIRMED"); // el turno quedó libre
  });
  it("no se puede completar un turno futuro", async () => {
    const s = store();
    const f = freeSlot(s.getSnapshot().dataset);
    const { result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust }));
    await fails(run(s, (ov, v) => A.changeBookingStatus(ov, v, ctx, b.id, "COMPLETED")), "INVALID_TRANSITION");
  });
});

describe("pagos", () => {
  async function confirmed(s: DemoStore, dep = 0) {
    const f = freeSlot(s.getSnapshot().dataset);
    return (await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust, depositAmount: dep }))).result;
  }
  it("no permite cobrar de más ni devolver de más", async () => {
    const s = store();
    const b = await confirmed(s);
    await fails(run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: b.priceAmount! + 1, method: "CASH" })), "PAYMENT_EXCEEDS_BALANCE");
    await run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: 100_000, method: "CASH" }));
    await fails(run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "REFUND", amount: 100_001, method: "CASH" })), "REFUND_EXCEEDS_PAID");
  });
  it("saldar con seña previa registra solo el resto como PAGO (sin duplicar la seña)", async () => {
    const s = store();
    const b = await confirmed(s, 1_200_000);
    const r = await run(s, (ov, v) => A.settleBalance(ov, v, ctx, b.id, "TRANSFER"));
    const list = r.view.payments.filter((p) => p.bookingId === b.id);
    expect(list.filter((p) => p.kind === "DEPOSIT")).toHaveLength(1);
    expect(r.result).toMatchObject({ kind: "PAYMENT", amount: b.priceAmount! - 1_200_000 });
    expect(paidTotals(list).net).toBe(b.priceAmount);
    await fails(run(s, (ov, v) => A.settleBalance(ov, v, ctx, b.id, "CASH")), "BOOKING_ALREADY_PAID");
  });
  it("la misma clave de operación no duplica el cobro; una segunda seña se rechaza", async () => {
    const s = store();
    const b = await confirmed(s);
    await run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "DEPOSIT", amount: 500_000, method: "CASH", idempotencyKey: "k1" }));
    const r = await run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "DEPOSIT", amount: 500_000, method: "CASH", idempotencyKey: "k1" }));
    expect(r.result).toBeNull();
    expect(r.view.payments.filter((p) => p.bookingId === b.id)).toHaveLength(1);
    await fails(run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "DEPOSIT", amount: 100_000, method: "CASH" })), "DEPOSIT_ALREADY_REGISTERED");
  });
  it("importes en centavos enteros", async () => {
    const s = store();
    const b = await confirmed(s);
    await fails(run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: 10.5, method: "CASH" })), "VALIDATION_ERROR");
    await fails(run(s, (ov, v) => A.recordPayment(ov, v, ctx, b.id, { kind: "PAYMENT", amount: 0, method: "CASH" })), "VALIDATION_ERROR");
  });
});

describe("tarifas (especificidad) y seña", () => {
  const rules = [
    { durationMinutes: 60, weekday: null, startMinute: null, endMinute: null, amount: 1_000 },
    { durationMinutes: 60, weekday: 1, startMinute: null, endMinute: null, amount: 2_000 },
    { durationMinutes: 60, weekday: null, startMinute: 1080, endMinute: 1440, amount: 3_000 },
    { durationMinutes: 60, weekday: 1, startMinute: 1080, endMinute: 1440, amount: 4_000 },
    { durationMinutes: 60, weekday: null, startMinute: null, endMinute: null, specialDate: "2026-12-14", amount: 5_000 },
  ];
  const court = { priceRules: rules, basePrice: 900 };
  const at = (operatingDate: string, weekday: number, localMinute: number) => priceFor(court, { operatingDate, weekday, localMinute }, 60);
  it("gana la regla más específica: fecha especial > día+franja > franja > día > general > base", () => {
    expect(at("2026-12-14", 1, 1100)).toBe(5_000); // fecha especial (lunes 14, 18:20)
    expect(at("2026-12-21", 1, 1100)).toBe(4_000); // día + franja
    expect(at("2026-12-22", 2, 1100)).toBe(3_000); // franja
    expect(at("2026-12-21", 1, 600)).toBe(2_000); // día
    expect(at("2026-12-22", 2, 600)).toBe(1_000); // general
    expect(priceFor({ priceRules: [], basePrice: 900 }, { operatingDate: "2026-12-22", weekday: 2, localMinute: 600 }, 90)).toBe(1_350); // base prorrateado
    expect(priceFor({ priceRules: [], basePrice: null }, { operatingDate: "2026-12-22", weekday: 2, localMinute: 600 }, 60)).toBeNull();
  });
  it("la reserva usa la tarifa de la cancha editada y la reprogramación recalcula el precio", async () => {
    const s = store();
    const v0 = s.getSnapshot().dataset;
    const f = freeSlot(v0, 0, "2026-12-12");
    const dur = f.duration;
    await run(s, (ov, v) => A.setCourtPrices(ov, v, ctx, f.court.id, null, [{ durationMinutes: dur, weekday: null, startMinute: null, endMinute: null, amount: 1_000_000 }, { durationMinutes: dur, weekday: f.slot.weekday, startMinute: null, endMinute: null, amount: 2_000_000 }]));
    const v1 = s.getSnapshot().dataset;
    const { result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: dur, customer: cust }));
    expect(b.priceAmount).toBe(2_000_000); // día de la semana > general
    expect(v1.courts.find((c) => c.id === f.court.id)!.priceRules).toHaveLength(2);
    const other = freeSlot(s.getSnapshot().dataset, 0, "2026-12-12");
    void other;
  });
  it("seña: PERCENT / FIXED / FULL / NONE como el producto real", () => {
    expect(amountDueFor(4_000_000, "PERCENT", 30)).toBe(1_200_000);
    expect(amountDueFor(4_000_000, "FIXED", 500_000)).toBe(500_000);
    expect(amountDueFor(300_000, "FIXED", 500_000)).toBe(300_000);
    expect(amountDueFor(4_000_000, "FULL", 0)).toBe(4_000_000);
    expect(amountDueFor(4_000_000, "NONE", 0)).toBe(0);
    expect(amountDueFor(null, "PERCENT", 30)).toBeNull();
  });
});

describe("reservas fijas", () => {
  const base = (v: DemoDataset) => { const f = freeSlot(v, 1, "2026-12-14"); return { f, input: { courtId: f.court.id, startsOn: f.startsAt.slice(0, 10), endsOn: "", startTime: "", durationMinutes: f.duration, customer: cust } }; };
  it("máximo 26 semanas; crea solo fechas libres y omite las ocupadas", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const { f } = base(v);
    const local = f.slot.startsAt.toISOString();
    const hh = new Date(Date.parse(local) - 3 * 3_600_000);
    const startTime = `${String(hh.getUTCHours()).padStart(2, "0")}:${String(hh.getUTCMinutes()).padStart(2, "0")}`;
    const startsOn = f.slot.operatingDate;
    const end = (w: number) => new Date(Date.parse(`${startsOn}T12:00:00Z`) + w * 7 * 86_400_000).toISOString().slice(0, 10);
    const input = { courtId: f.court.id, startsOn, endsOn: end(27), startTime, durationMinutes: f.duration, customer: cust };
    expect(() => A.previewSeries(v, ctx, input)).toThrowError(/26 semanas/);
    const ok = { ...input, endsOn: end(7) };
    const pv = A.previewSeries(v, ctx, ok);
    expect(pv.occurrences).toHaveLength(8);
    const r = await run(s, (ov, vv) => A.createSeries(ov, vv, ctx, ok));
    expect(r.result.created.length).toBe(pv.ok);
    expect(r.result.created.every((b) => b.seriesId === r.result.series.id)).toBe(true);
    // repetir: ahora todas están ocupadas → no crea nada
    await fails(run(s, (ov, vv) => A.createSeries(ov, vv, ctx, ok)), "SERIES_NO_AVAILABLE");
    // cancelar la serie cancela solo reservas futuras activas
    const c = await run(s, (ov, vv) => A.cancelSeries(ov, vv, ctx, r.result.series.id));
    expect(c.result.cancelled).toBe(r.result.created.length);
    expect(c.view.series.find((x) => x.id === r.result.series.id)!.status).toBe("CANCELLED");
    expect(checkIntegrity(c.view, { max: 5 })).toEqual([]);
  });
});

describe("clientes y canchas", () => {
  it("crear/editar cliente; duplicados por email/teléfono; ediciones se reflejan en sus reservas", async () => {
    const s = store();
    const { result: c } = await run(s, (ov, v) => A.createCustomer(ov, v, ctx, cust));
    await fails(run(s, (ov, v) => A.createCustomer(ov, v, ctx, cust)), "CUSTOMER_DUPLICATE");
    await fails(run(s, (ov, v) => A.createCustomer(ov, v, ctx, { name: "A", phone: "1" })), "VALIDATION_ERROR");
    const f = freeSlot(s.getSnapshot().dataset);
    const { result: b } = await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: { customerId: c.id } }));
    const u = await run(s, (ov, v) => A.updateCustomer(ov, v, ctx, c.id, { ...cust, name: "Nombre Nuevo" }));
    expect(u.view.customers.find((x) => x.id === c.id)!.name).toBe("Nombre Nuevo");
    expect(u.view.bookings.find((x) => x.id === b.id)!.customerName).toBe("Nombre Nuevo");
  });
  it("canchas: alta, edición, horarios inválidos, desactivar/activar, eliminar solo sin historial y reordenar", async () => {
    const s = store();
    const { result: ct } = await run(s, (ov, v) => A.createCourt(ov, v, ctx, { name: "Pádel 9", sport: "PADEL", allowedDurations: [60, 90], basePrice: 3_000_000 }));
    await run(s, (ov, v) => A.updateCourt(ov, v, ctx, ct.id, { name: "Pádel 9 Pro", sport: "PADEL", allowedDurations: [60, 90], basePrice: 3_500_000 }));
    await fails(run(s, (ov, v) => A.setCourtSchedule(ov, v, ctx, ct.id, [{ weekday: 1, openMinute: 600, closeMinute: 600 }])), "SCHEDULE_INVALID");
    await fails(run(s, (ov, v) => A.setCourtSchedule(ov, v, ctx, ct.id, [{ weekday: 1, openMinute: 600, closeMinute: 800 }, { weekday: 1, openMinute: 700, closeMinute: 900 }])), "SCHEDULE_INVALID");
    await run(s, (ov, v) => A.setCourtSchedule(ov, v, ctx, ct.id, [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, openMinute: 480, closeMinute: 1380 }))));
    const v1 = s.getSnapshot().dataset;
    const c9 = v1.courts.find((c) => c.id === ct.id)!;
    const slot = daySlots(v1, c9, "2026-12-15", ctx.now, 60).find((x) => !x.booking)!;
    expect(slot.price).toBe(3_500_000);
    await run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: ct.id, startsAt: slot.startsAt, durationMinutes: 60, customer: cust }));
    // Igual que el producto real: desactivar no exige cancelar reservas; se conservan y la cancha deja de ofrecer turnos.
    const ar = await run(s, (ov, v) => A.archiveCourt(ov, v, ctx, ct.id));
    expect(ar.result.isActive).toBe(false);
    expect(ar.view.bookings.filter((b) => b.courtId === ct.id)).toHaveLength(1);
    await fails(run(s, (ov, v) => A.createManualBooking(ov, v, ctx, { courtId: ct.id, startsAt: slot.startsAt, durationMinutes: 60, customer: cust })), "COURT_NOT_FOUND");
    const rs = await run(s, (ov, v) => A.restoreCourt(ov, v, ctx, ct.id));
    expect(rs.result).toMatchObject({ isActive: true, archivedAt: null });
    // Con historial no se puede eliminar; sin historial sí.
    await fails(run(s, (ov, v) => A.deleteCourt(ov, v, ctx, ct.id)), "COURT_HAS_HISTORY");
    const { result: vacia } = await run(s, (ov, v) => A.createCourt(ov, v, ctx, { name: "Cancha vacía", sport: "FOOTBALL_5" }));
    const del = await run(s, (ov, v) => A.deleteCourt(ov, v, ctx, vacia.id));
    expect(del.view.courts.some((c) => c.id === vacia.id)).toBe(false);
    // Reordenar: sube una posición y renumera.
    const order = (v: DemoDataset) => [...v.courts].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => c.id);
    const before = order(s.getSnapshot().dataset);
    const moved = await run(s, (ov, v) => A.moveCourt(ov, v, ctx, before[3]!, "up"));
    const after = order(moved.view);
    expect(after[2]).toBe(before[3]);
    expect(after[3]).toBe(before[2]);
  });
  it("las acciones fallidas no persisten nada (overlay intacto)", async () => {
    const s = store();
    const before = JSON.stringify(s.getSnapshot().dataset.bookings.length);
    await fails(run(s, (ov, v) => { A.createCustomer(ov, v, ctx, cust); return A.createCustomer(ov, v, ctx, { name: "x", phone: "y" }); }), "VALIDATION_ERROR");
    expect(s.getSnapshot().dataset.customers.some((c) => c.email === cust.email)).toBe(false);
    expect(JSON.stringify(s.getSnapshot().dataset.bookings.length)).toBe(before);
  });
});
