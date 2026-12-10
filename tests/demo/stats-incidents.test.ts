import { describe, expect, it } from "vitest";
import { getBaseDataset } from "@/demo/store/store";
import { emptyOverlay, materialize } from "@/demo/store/overlay";
import { archiveCourt, restoreCourt, createCourt } from "@/demo/domain/mutations";
import { buildActivityIntervals, courtEvents } from "@/demo/domain/court-activity";
import { computeStats } from "@/demo/domain/stats";
import { delta, resolveRange } from "@/demo/domain/periods";
import { confirmTransfer, createOnlineBooking, rejectTransfer, reportTransfer } from "@/demo/domain/public";
import { resolveIncident, createIncidentManual } from "@/demo/domain/incidents";
import { isDemoError } from "@/demo/domain/errors";
import { checkIntegrity } from "@/demo/domain/integrity";
import { daySlots } from "@/demo/domain/availability";
import type { DemoDataset } from "@/demo/types";

const NOW = new Date("2026-12-09T15:00:00Z");
const base = getBaseDataset(20260101, "2026-12-09");
const tz = base.tenant.timezone;

describe("estadísticas", () => {
  const r = resolveRange({ period: "month" }, tz, NOW);
  it("resuelve el mes y el período anterior de igual largo; delta nulo si el previo es 0", () => {
    expect(r.current).toMatchObject({ from: "2026-12-01", to: "2026-12-31", days: 31 });
    expect(r.previous).toMatchObject({ from: "2026-10-31", to: "2026-11-30", days: 31 });
    expect(delta(5, 0)).toBeNull();
    expect(delta(15, 10)).toBe(50);
  });
  it("todo sale del estado local: reservas, ocupación coherente y distribución por hora/día suman las reservas", () => {
    const s = computeStats(base, r.current, {}, NOW);
    expect(s.bookings).toBeGreaterThan(0);
    expect(s.byHour.reduce((a, h) => a + h.count, 0)).toBe(s.bookings);
    expect(s.byWeekday.reduce((a, h) => a + h.count, 0)).toBe(s.bookings);
    expect(s.occupancy).toBeGreaterThan(0);
    expect(s.occupancy).toBeLessThanOrEqual(100);
    expect(s.courts.reduce((a, c) => a + c.bookings, 0)).toBe(s.bookings);
  });
  it("filtrar por deporte reduce el universo", () => {
    const all = computeStats(base, r.current, {}, NOW);
    const padel = computeStats(base, r.current, { sport: "PADEL" }, NOW);
    expect(padel.bookings).toBeLessThan(all.bookings);
    expect(padel.courts.every((c) => c.sport === "PADEL")).toBe(true);
  });
  it("un cierre por feriado reduce la capacidad y un horario especial la modifica", () => {
    const withoutEx: DemoDataset = { ...base, exceptions: [] };
    const a = computeStats(withoutEx, r.current, {}, NOW);
    const b = computeStats(base, r.current, {}, NOW);
    expect(b.openMinutes).not.toBe(a.openMinutes);
  });
  it("los bloqueos NO reducen la capacidad (igual que producción)", () => {
    const a = computeStats({ ...base, blocks: [] }, r.current, {}, NOW);
    const b = computeStats(base, r.current, {}, NOW);
    expect(b.openMinutes).toBe(a.openMinutes);
  });
});

describe("capacidad histórica de canchas", () => {
  it("una cancha desactivada conserva su historial y solo cuenta capacidad mientras estuvo activa", () => {
    const court = base.courts.find((c) => c.isActive)!;
    const ov = emptyOverlay();
    archiveCourt(ov, base, { now: new Date("2026-12-15T12:00:00Z") }, court.id);
    const v = materialize(base, ov);
    const c = v.courts.find((x) => x.id === court.id)!;
    expect(c.isActive).toBe(false);
    expect(v.bookings.filter((b) => b.courtId === court.id).length).toBe(base.bookings.filter((b) => b.courtId === court.id).length);
    const range = { from: "2026-12-01", to: "2026-12-31", days: 31 };
    const before = computeStats(base, range, { courtId: court.id }, NOW).openMinutes;
    const after = computeStats(v, range, { courtId: court.id }, new Date("2026-12-20T12:00:00Z")).openMinutes;
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);
    expect(courtEvents(c).map((e) => e.action)).toEqual(["court.deactivated"]);
  });
  it("reactivar agrega un alta y vuelve a sumar capacidad; una cancha nueva no tiene capacidad previa a su alta", () => {
    const court = base.courts.find((c) => c.isActive)!;
    const ov = emptyOverlay();
    archiveCourt(ov, base, { now: new Date("2026-12-10T00:00:00Z") }, court.id);
    let v = materialize(base, ov);
    restoreCourt(ov, v, { now: new Date("2026-12-20T00:00:00Z") }, court.id);
    v = materialize(base, ov);
    const { intervals } = buildActivityIntervals(v.courts.find((c) => c.id === court.id)!, Date.parse("2026-12-25T00:00:00Z"), 0);
    expect(intervals).toHaveLength(2);
    const nu = createCourt(ov, v, { now: new Date("2026-12-20T00:00:00Z") }, { name: "Cancha Nueva", sport: "PADEL" } as never);
    expect(nu.createdAt).toBe("2026-12-20T00:00:00.000Z");
  });
  it("una cancha inactiva sin registro de baja se marca no confiable y usa todo el período", () => {
    const { reliable } = buildActivityIntervals({ isActive: false, archivedAt: null, createdAt: undefined }, 1, 0);
    expect(reliable).toBe(false);
  });
});

describe("incidencias", () => {
  const court = base.courts.find((c) => c.isActive)!;
  const cust = { name: "Visitante Demo", phone: "DEMO 7001", email: "demo7001@example.com" };
  function newBooking(now: Date, view: DemoDataset = base) {
    const ov = emptyOverlay();
    const day = "2026-12-14";
    const slot = daySlots(view, court, day, now).find((s) => !s.booking)!;
    const { booking } = createOnlineBooking(ov, view, { now }, { courtId: court.id, startsAt: slot.startsAt.toISOString(), durationMinutes: court.allowedDurations[0]!, customer: cust, idempotencyKey: `k-${slot.startsAt.toISOString()}` });
    return { ov, v: materialize(view, ov), booking };
  }
  it("transferencia informada fuera de plazo crea UNA incidencia LATE_TRANSFER y no reconfirma", () => {
    const { ov, v, booking } = newBooking(NOW);
    const late = new Date(NOW.getTime() + 24 * 3_600_000);
    expect(reportTransfer(ov, v, { now: late }, booking.id, "ABC123")).toEqual({ status: "late" });
    reportTransfer(ov, materialize(base, ov), { now: late }, booking.id, "ABC123");
    const w = materialize(base, ov);
    expect(w.incidents.filter((i) => i.kind === "LATE_TRANSFER")).toHaveLength(1);
    expect(w.bookings.find((b) => b.id === booking.id)!.status).not.toBe("CONFIRMED");
    expect(checkIntegrity(w, { max: 5 })).toEqual([]);
  });
  it("confirmar con diferencia abre UNDERPAID/OVERPAID; una referencia repetida bloquea la segunda confirmación", () => {
    const { ov, v, booking } = newBooking(NOW);
    reportTransfer(ov, v, { now: NOW }, booking.id, "REF-777");
    let w = materialize(base, ov);
    const b = w.bookings.find((x) => x.id === booking.id)!;
    confirmTransfer(ov, w, { now: NOW }, b.id, { receivedAmount: (b.amountDue ?? 0) - 100, difference: "ACCEPT_PARTIAL", expectedVersion: b.version });
    w = materialize(base, ov);
    const inc = w.incidents.find((i) => i.bookingId === b.id)!;
    expect(inc.kind).toBe("UNDERPAID");
    expect(inc.amount).toBe(100);
    // Otra reserva con la misma referencia
    const slot2 = daySlots(w, court, "2026-12-15", NOW).find((s) => !s.booking)!;
    const r2 = createOnlineBooking(ov, w, { now: NOW }, { courtId: court.id, startsAt: slot2.startsAt.toISOString(), durationMinutes: court.allowedDurations[0]!, customer: { name: "Otro Demo", phone: "DEMO 7002", email: "demo7002@example.com" }, idempotencyKey: "k-otro" }).booking;
    w = materialize(base, ov);
    reportTransfer(ov, w, { now: NOW }, r2.id, "REF-777");
    w = materialize(base, ov);
    expect(w.incidents.some((i) => i.bookingId === r2.id && i.kind === "DUPLICATE_REFERENCE")).toBe(true);
    const b2 = w.bookings.find((x) => x.id === r2.id)!;
    try { confirmTransfer(ov, w, { now: NOW }, b2.id, { receivedAmount: b2.amountDue ?? 0, expectedVersion: b2.version }); throw new Error("debía fallar"); } catch (e) { expect(isDemoError(e) && e.code).toBe("REFERENCE_ALREADY_USED"); }
  });
  it("rechazar con dinero recibido abre PAID_BUT_REJECTED y el dinero NO se cuenta como cobrado; resolver cierra la incidencia", () => {
    const { ov, v, booking } = newBooking(NOW);
    reportTransfer(ov, v, { now: NOW }, booking.id, "REF-999");
    let w = materialize(base, ov);
    const b = w.bookings.find((x) => x.id === booking.id)!;
    rejectTransfer(ov, w, { now: NOW }, b.id, "Importe no coincide", b.version, { received: true, amount: b.amountDue });
    w = materialize(base, ov);
    expect(w.payments.filter((p) => p.bookingId === b.id)).toHaveLength(0);
    const inc = w.incidents.find((i) => i.kind === "PAID_BUT_REJECTED")!;
    expect(inc.status).toBe("OPEN");
    resolveIncident(ov, w, { now: NOW }, inc.id, "REFUNDED_EXTERNALLY", "Devuelto por transferencia");
    w = materialize(base, ov);
    const done = w.incidents.find((i) => i.id === inc.id)!;
    expect(done).toMatchObject({ status: "RESOLVED", resolution: "REFUNDED_EXTERNALLY" });
    try { resolveIncident(ov, w, { now: NOW }, inc.id, "OTHER"); throw new Error("x"); } catch (e) { expect(isDemoError(e) && e.code).toBe("ALREADY_PROCESSED"); }
  });
  it("alta manual no duplica una abierta del mismo tipo", () => {
    const { ov, v, booking } = newBooking(NOW);
    createIncidentManual(ov, v, { now: NOW }, booking.id, { kind: "OTHER", notes: "x" });
    const w = materialize(base, ov);
    createIncidentManual(ov, w, { now: NOW }, booking.id, { kind: "OTHER", notes: "y" });
    expect(materialize(base, ov).incidents).toHaveLength(1);
  });
});
