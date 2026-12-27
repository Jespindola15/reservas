import { describe, expect, it } from "vitest";
import { getBaseDataset } from "@/demo/store/store";
import { financeReport } from "@/demo/domain/reports";
import { resolvePeriod } from "@/demo/domain/periods";
import { computeStats } from "@/demo/domain/stats";
import { buildActivityIntervals } from "@/demo/domain/court-activity";
import type { DemoBooking, DemoDataset, DemoPayment } from "@/demo/types";

/** Regresiones de las diferencias halladas por la auditoría de paridad real↔demo (Entrega 5 §5–§6). La comparación completa corre en tests/integration/parity-demo-real-*.test.ts. */
const D = "2026-12-09";
const base = getBaseDataset(20260101, D);
const tz = base.tenant.timezone;
const court = base.courts.find((c) => c.isActive)!;
const cust = base.customers[0]!;
const at = (h: number) => new Date(`${D}T${String(h).padStart(2, "0")}:00:00-03:00`).toISOString();
const bk = (id: string, h: number, over: Partial<DemoBooking> = {}): DemoBooking => ({
  id, code: id, courtId: court.id, customerId: cust.id, status: "CONFIRMED", source: "MANUAL", origin: null, startsAt: at(h), endsAt: at(h + 1), operatingDate: D, durationMinutes: 60,
  priceAmount: 100_000, currency: "ARS", customerName: "C", customerPhone: "", customerEmail: "", notes: null, internalNotes: null, expiresAt: null, confirmedAt: null, cancelledAt: null,
  cancelReason: null, seriesId: null, paymentStatus: null, amountDue: null, transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: null,
  paymentReceivedAmount: null, createdAt: at(7), updatedAt: at(7), version: 1, ...over,
});
const pay = (id: string, b: string, amount: number): DemoPayment => ({ id, bookingId: b, kind: "DEPOSIT", method: "CASH", amount, note: null, paidAt: at(8), recordedBy: null });
const ds = (bookings: DemoBooking[], payments: DemoPayment[] = []): DemoDataset => ({ ...base, bookings, payments, incidents: [], series: [], exceptions: [], blocks: [] });
const NOW = new Date(`${D}T20:00:00-03:00`);

describe("paridad con el producto real (correcciones de la Entrega 5)", () => {
  it("Finanzas: 'movimientos' cuenta solo la moneda del complejo; el paginado usa todas las filas", () => {
    const v = ds([bk("a", 10), bk("b", 11, { currency: "USD" })], [pay("p1", "a", 1000), pay("p2", "b", 500)]);
    const f = financeReport(v, resolvePeriod({ periodo: "hoy" }, tz, NOW), {});
    expect(f.movements).toBe(1);
    expect(f.totalRows).toBe(2);
    expect(f.otherCurrencies).toEqual([{ currency: "USD", collected: 500, deposits: 500, refunds: 0 }]);
  });
  it("Estadísticas: 'sin precio' incluye las ausencias sin precio (como producción)", () => {
    const v = ds([bk("a", 10, { priceAmount: null }), bk("n", 11, { status: "NO_SHOW", priceAmount: null })]);
    expect(computeStats(v, { from: D, to: D, days: 1 }, {}, NOW).withoutPrice).toBe(2);
  });
  it("capacidad: cancha archivada sin auditoría ni turnos del período no aporta capacidad; con turnos cuenta el período y se marca no confiable", () => {
    const c = { ...court, isActive: false, archivedAt: null, activityLog: [] };
    expect(buildActivityIntervals(c, 0, 0)).toEqual({ intervals: [], reliable: false });
    const view = (bs: DemoBooking[]): DemoDataset => ({ ...ds(bs), courts: base.courts.map((x) => (x.id === court.id ? c : x)) });
    const range = { from: D, to: D, days: 1 };
    const empty = computeStats(view([]), range, { courtId: court.id }, NOW);
    expect(empty.openMinutes).toBe(0);
    expect(empty.courts).toHaveLength(0);
    const withB = computeStats(view([bk("a", 10)]), range, { courtId: court.id }, NOW);
    expect(withB.courts[0]!.unreliable).toBe(true);
    expect(withB.openMinutes).toBeGreaterThan(0);
  });
  it("capacidad: una cancha archivada con solo turnos cancelados sigue listada (igual que producción)", () => {
    const c = { ...court, isActive: false, archivedAt: null, activityLog: [{ action: "court.deactivated" as const, at: at(0) }] };
    const v: DemoDataset = { ...ds([bk("x", 10, { status: "CANCELLED" })]), courts: base.courts.map((x) => (x.id === court.id ? { ...c, createdAt: "2026-01-01T00:00:00.000Z" } : x)) };
    const s = computeStats(v, { from: D, to: D, days: 1 }, { courtId: court.id }, NOW);
    expect(s.courts.map((x) => x.courtId)).toEqual([court.id]);
  });
});

describe("exportaciones: datos que sí existen en el estado local no se rotulan como 0/desconocido", () => {
  it("reprogramaciones y quién cargó la reserva salen del estado local", async () => {
    const { emptyOverlay, materialize } = await import("@/demo/store/overlay");
    const { createManualBooking, rescheduleBooking } = await import("@/demo/domain/mutations");
    const { BUILDERS } = await import("@/demo/exports/datasets");
    const { daySlots } = await import("@/demo/domain/availability");
    const now = new Date("2026-12-09T12:00:00Z");
    const ov = emptyOverlay();
    const slots = daySlots(base, court, "2026-12-14", now).filter((s) => !s.booking);
    const b = createManualBooking(ov, base, { now }, { courtId: court.id, startsAt: slots[0]!.startsAt.toISOString(), durationMinutes: court.allowedDurations[0]!, customer: { name: "Visitante Demo", phone: "DEMO 7001", email: "demo7001@example.com" } });
    const v1 = materialize(base, ov);
    rescheduleBooking(ov, v1, { now }, b.id, { startsAt: slots[3]!.startsAt.toISOString() });
    const v2 = materialize(base, ov);
    const t = { name: v2.tenant.name, timezone: tz, currency: v2.tenant.currency, slug: v2.tenant.slug };
    const built = BUILDERS.reservas(v2, t, { periodo: "rango", desde: "2026-12-14", hasta: "2026-12-14", formato: "xlsx" }, now);
    const sheet = built.workbook.tables.find((x) => x.name === "Reservas")!;
    const row = sheet.rows.find((r) => r[0] === b.code)!;
    const col = (key: string) => sheet.columns.findIndex((c) => c.key === key);
    expect(row[col("reschedules")]).toBe(1);
    expect(row.includes("Valeria Demo")).toBe(true);
    expect(built.workbook.tables.find((x) => x.name === "Cancelaciones")!.rows.some((r) => r[0] === b.code && String(r[1]).startsWith("Reprogramada"))).toBe(true);
  });
});
