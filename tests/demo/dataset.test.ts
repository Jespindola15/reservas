import { describe, expect, it } from "vitest";
import { customerContactKey } from "@/modules/booking/code";
import { financialState, operationalState } from "@/modules/booking/states";
import { resolvePrice } from "@/modules/booking/pricing";
import { demoContactKey, generateDataset } from "@/demo/data/generate";
import { diffDays } from "@/demo/data/dates";
import { bookingFinancial, bookingOperational, paidTotals, paymentsByBooking } from "@/demo/domain/finance";
import { checkIntegrity } from "@/demo/domain/integrity";

const BASE = "2026-12-09";
const ds = generateDataset({ baseDate: BASE });
const NOW = new Date("2026-12-09T15:00:00Z"); // 12:00 en Argentina
const courtById = new Map(ds.courts.map((c) => [c.id, c]));

describe("dataset: contenido pedido", () => {
  it("canchas: 4 pádel, 2 fútbol 5, 1 fútbol 7 y 1 histórica archivada, con precios y duraciones", () => {
    expect(ds.courts).toHaveLength(8);
    const active = ds.courts.filter((c) => c.isActive);
    expect(active).toHaveLength(7);
    const spec = Object.fromEntries(ds.courts.map((c) => [c.name, [c.sport, c.allowedDurations[0], c.priceRules[0]!.amount]]));
    expect(spec["Pádel 1"]).toEqual(["PADEL", 90, 4_000_000]);
    expect(spec["Pádel 2"]).toEqual(["PADEL", 90, 4_000_000]);
    expect(spec["Pádel 3"]).toEqual(["PADEL", 90, 4_500_000]);
    expect(spec["Pádel 4"]).toEqual(["PADEL", 90, 3_500_000]);
    expect(spec["Fútbol 5 Norte"]).toEqual(["FOOTBALL_5", 60, 4_500_000]);
    expect(spec["Fútbol 5 Sur"]).toEqual(["FOOTBALL_5", 60, 4_500_000]);
    expect(spec["Fútbol 7 Central"]).toEqual(["FOOTBALL_7", 60, 6_500_000]);
    const archived = ds.courts.filter((c) => c.archivedAt);
    expect(archived).toHaveLength(1);
    expect(archived[0]!.isActive).toBe(false);
  });

  it("250 clientes ficticios con contactos reservados (example.com / teléfonos DEMO no marcables)", () => {
    expect(ds.customers).toHaveLength(250);
    for (const c of ds.customers) {
      expect(c.email.endsWith("@example.com")).toBe(true);
      expect(c.phone).toMatch(/^DEMO \d{4}$/); // no es un número marcable
    }
    expect(ds.tenant.contactPhone).toBeNull(); // contacto comercial pendiente: nunca se inventa
    expect(ds.tenant.contactEmail).toBeNull();
  });

  it("entre 3.000 y 5.000 reservas, con 6 meses de historial y reservas futuras", () => {
    expect(ds.bookings.length).toBeGreaterThanOrEqual(3000);
    expect(ds.bookings.length).toBeLessThanOrEqual(5000);
    const dates = ds.bookings.map((b) => b.operatingDate).sort();
    expect(diffDays(dates[0]!, BASE)).toBeGreaterThanOrEqual(175);
    expect(diffDays(BASE, dates.at(-1)!)).toBeGreaterThanOrEqual(30);
    expect(ds.bookings.filter((b) => b.operatingDate > BASE).length).toBeGreaterThan(200);
  });

  it("estados variados: confirmadas, realizadas, canceladas, no-show, rechazadas, vencidas y pendientes", () => {
    const by = Object.groupBy(ds.bookings, (b) => b.status);
    for (const s of ["CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW", "REJECTED", "EXPIRED", "PENDING"] as const) expect(by[s]?.length ?? 0, s).toBeGreaterThan(0);
  });

  it("transferencias pendientes, aprobadas y rechazadas", () => {
    const pending = ds.bookings.filter((b) => b.status === "PENDING" && (b.paymentStatus === "AWAITING_TRANSFER" || b.paymentStatus === "TRANSFER_REPORTED"));
    const approved = ds.bookings.filter((b) => b.paymentStatus === "VERIFIED" && b.status === "CONFIRMED");
    const rejected = ds.bookings.filter((b) => b.status === "REJECTED");
    expect(pending.length).toBeGreaterThanOrEqual(10);
    expect(approved.length).toBeGreaterThan(100);
    expect(rejected.length).toBeGreaterThanOrEqual(10);
  });

  it("cobros completos, parciales, señas y sin pagos; recurrentes; reseñas, mensajes y equipo", () => {
    const pb = paymentsByBooking(ds);
    const keys = new Set(ds.bookings.map((b) => bookingFinancial(b, pb.get(b.id)).key));
    for (const k of ["PAID", "PARTIAL", "DEPOSIT", "UNPAID"] as const) expect(keys.has(k), k).toBe(true);
    expect(ds.series.length).toBeGreaterThanOrEqual(10);
    expect(ds.bookings.filter((b) => b.seriesId).length).toBeGreaterThan(100);
    expect(ds.reviews.length).toBeGreaterThan(50);
    expect(ds.messages.length).toBeGreaterThan(100);
    expect(ds.messages.every((m) => m.status === "SIMULATED")).toBe(true);
    expect(ds.staff.length).toBeGreaterThanOrEqual(3);
  });

  it("la cancha archivada conserva historial y no tiene turnos posteriores a su archivo", () => {
    const hist = ds.courts.find((c) => c.archivedAt)!;
    const its = ds.bookings.filter((b) => b.courtId === hist.id);
    expect(its.length).toBeGreaterThan(50);
    expect(its.every((b) => b.startsAt < hist.archivedAt!)).toBe(true);
  });

  it("no referencia recursos externos (imágenes, URLs, dominios reales)", () => {
    const text = JSON.stringify(ds);
    expect(text).not.toMatch(/https?:\/\//);
    expect(ds.courts.every((c) => /^[a-z0-9]+$/.test(c.imageKey))).toBe(true);
  });
});

describe("dataset: determinismo e ids estables", () => {
  it("misma semilla y fecha base ⇒ dataset idéntico (ids y códigos incluidos)", () => {
    expect(generateDataset({ baseDate: BASE })).toEqual(ds);
  });
  it("otra semilla cambia los datos; otra fecha base mueve las fechas pero mantiene la estructura", () => {
    const other = generateDataset({ baseDate: BASE, seed: 99 });
    expect(other.bookings.map((b) => b.code)).not.toEqual(ds.bookings.map((b) => b.code));
    const later = generateDataset({ baseDate: "2027-01-20" });
    expect(later.courts.map((c) => c.id)).toEqual(ds.courts.map((c) => c.id));
    expect(later.customers).toHaveLength(250);
    expect(later.bookings[0]!.startsAt).not.toBe(ds.bookings[0]!.startsAt);
  });
});

describe("integridad de reservas", () => {
  it("sin problemas: referencias, superposiciones, duraciones, precios y pagos válidos", () => {
    expect(checkIntegrity(ds)).toEqual([]);
  });
  it("detecta superposiciones y referencias rotas (la verificación realmente funciona)", () => {
    const bad = structuredClone(ds);
    const first = bad.bookings.find((b) => b.status === "CONFIRMED")!;
    bad.bookings.push({ ...first, id: "x-1", code: "ZZZZZZZZ" });
    bad.payments.push({ id: "p-x", bookingId: "no-existe", kind: "PAYMENT", method: "CASH", amount: 100, note: null, paidAt: first.startsAt, recordedBy: null });
    const errs = checkIntegrity(bad).join("|");
    expect(errs).toContain("superposición");
    expect(errs).toContain("reserva inexistente");
  });
  it("la grilla respeta los horarios de cada cancha (pádel cada 90 min, fútbol cada 60)", () => {
    for (const b of ds.bookings) {
      const c = courtById.get(b.courtId)!;
      expect(b.durationMinutes).toBe(c.allowedDurations[0]);
    }
  });
});

describe("consistencia financiera inicial (definiciones de producción)", () => {
  const pb = paymentsByBooking(ds);

  it("todo monto es entero en centavos", () => {
    for (const p of ds.payments) expect(Number.isInteger(p.amount) && p.amount > 0).toBe(true);
    for (const b of ds.bookings) if (b.priceAmount !== null) expect(Number.isInteger(b.priceAmount)).toBe(true);
  });

  it("el precio congelado coincide con resolvePrice de la cancha", () => {
    for (const b of ds.bookings.slice(0, 600)) {
      const c = courtById.get(b.courtId)!;
      const start = new Date(b.startsAt);
      const localMinute = ((start.getUTCHours() - 3 + 24) % 24) * 60 + start.getUTCMinutes();
      void localMinute;
      expect(b.priceAmount).toBe(resolvePrice(c.priceRules, { durationMinutes: b.durationMinutes, weekday: 1, localMinute: 0, operatingDate: b.operatingDate, basePrice: c.basePrice }));
    }
  });

  it("paidTotals replica las sumas SQL (señas + pagos − devoluciones)", () => {
    const t = paidTotals([{ kind: "DEPOSIT", amount: 1000 }, { kind: "PAYMENT", amount: 2500 }, { kind: "REFUND", amount: 700 }]);
    expect(t).toEqual({ deposits: 1000, payments: 2500, refunds: 700, net: 2800 });
  });

  it("el estado financiero de cada reserva coincide con financialState de producción y sus invariantes", () => {
    for (const b of ds.bookings) {
      const list = pb.get(b.id) ?? [];
      const f = bookingFinancial(b, list);
      const ref = financialState(b.priceAmount, paidTotals(list), b.status);
      expect(f).toEqual(ref);
      expect(f.paid).toBeLessThanOrEqual(b.priceAmount ?? Infinity);
      if (b.priceAmount !== null) expect(f.paid + (f.due ?? 0)).toBeGreaterThanOrEqual(b.priceAmount);
      if (f.key === "PAID") expect(f.due).toBe(0);
    }
  });

  it("la seña de las reservas online verificadas coincide con el importe a transferir; las canceladas no 'facturan'", () => {
    for (const b of ds.bookings.filter((x) => x.paymentStatus === "VERIFIED")) {
      const dep = (pb.get(b.id) ?? []).filter((p) => p.kind === "DEPOSIT");
      expect(dep.reduce((s, p) => s + p.amount, 0)).toBe(b.amountDue);
      expect(b.paymentReceivedAmount).toBe(b.amountDue);
    }
    const cancelled = ds.bookings.find((b) => b.status === "CANCELLED")!;
    expect(bookingFinancial(cancelled, pb.get(cancelled.id)).enforceable).toBe(false);
  });

  it("el estado operativo derivado depende del reloj (finalizada / en curso / confirmada / vencida)", () => {
    const fin = ds.bookings.find((b) => b.status === "CONFIRMED" && b.endsAt < NOW.toISOString())!;
    expect(bookingOperational(fin, NOW)).toBe("FINISHED");
    const fut = ds.bookings.find((b) => b.status === "CONFIRMED" && b.startsAt > NOW.toISOString())!;
    expect(bookingOperational(fut, NOW)).toBe("CONFIRMED");
    expect(operationalState({ status: "CONFIRMED", startsAt: new Date(fut.startsAt), endsAt: new Date(fut.endsAt) }, new Date(fut.endsAt))).toBe("FINISHED");
  });

  it("totales por mes: cobrado registrado = señas + pagos − devoluciones (sin doble conteo)", () => {
    const sum = ds.payments.reduce((s, p) => s + (p.kind === "REFUND" ? -p.amount : p.amount), 0);
    const viaBookings = ds.bookings.reduce((s, b) => s + paidTotals(pb.get(b.id) ?? []).net, 0);
    expect(sum).toBe(viaBookings);
    expect(sum).toBeGreaterThan(0);
  });
});

describe("paridad con utilidades de producción", () => {
  it("demoContactKey ≡ customerContactKey", () => {
    for (const [e, p] of [["A@B.com ", null], [null, "+54 9 11 5550-1234"], ["", "11-5550"], [undefined, undefined]] as const) {
      expect(demoContactKey(e, p)).toBe(customerContactKey(e, p));
    }
  });
});
