import { describe, expect, it } from "vitest";
import * as A from "@/demo/domain/mutations";
import * as P from "@/demo/domain/public";
import { isDemoError } from "@/demo/domain/errors";
import { checkIntegrity } from "@/demo/domain/integrity";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import type { DemoDataset } from "@/demo/types";
import { FakeStorage, fakeLocks } from "./helpers";

const clock = fixedClock("2026-12-09T15:00:00Z");
const store = () => { const s = new DemoStore({ storage: new FakeStorage(), clock, locks: fakeLocks(), writerId: "t" }); s.init(); return s; };
const ctx = { now: clock.now() };
const cust = (n = 1) => ({ name: `Jugador Demo ${n}`, phone: `DEMO 77${n}`, email: `jugador${n}@example.com` });
const fails = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect(isDemoError(e) && e.code).toBe(code); return; } throw new Error("debía fallar con " + code); };

function free(view: DemoDataset, n = 0, from = "2026-12-12") {
  const court = P.publicCourts(view)[n]!;
  for (let i = 0; i < 25; i++) {
    const date = new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
    const s = P.publicDayAvailability(view, court.id, date, court.allowedDurations[0]!, ctx.now).find((x) => x.available);
    if (s) return { court, startsAt: s.startsAt.toISOString(), duration: court.allowedDurations[0]!, price: s.price };
  }
  throw new Error("sin turnos");
}
const book = (s: DemoStore, f: ReturnType<typeof free>, n = 1, key = `k${n}-${f.court.id}-${f.startsAt}`) =>
  s.commit((ov, v) => P.createOnlineBooking(ov, v, ctx, { courtId: f.court.id, startsAt: f.startsAt, durationMinutes: f.duration, customer: cust(n), idempotencyKey: key }));

describe("reserva online local", () => {
  it("la reserva con seña queda PENDIENTE de transferencia, bloquea el turno y vence a los minutos del complejo", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const { result } = await book(s, f);
    const v = s.getSnapshot().dataset;
    expect(result.replayed).toBe(false);
    const b = result.booking;
    expect(b.status).toBe("PENDING");
    expect(b.paymentStatus).toBe("AWAITING_TRANSFER");
    expect(b.amountDue).toBeGreaterThan(0);
    expect(Date.parse(b.expiresAt!) - ctx.now.getTime()).toBe(v.paymentSettings.transferWindowMinutes * 60_000);
    // el turno ya no figura disponible y nadie más puede reservarlo
    expect(P.publicDayAvailability(v, f.court.id, b.operatingDate, f.duration, ctx.now).find((x) => x.startsAt.toISOString() === f.startsAt)!.available).toBe(false);
    await fails(book(s, f, 2), "SLOT_UNAVAILABLE");
    expect(checkIntegrity(v, { max: 5 })).toEqual([]);
  });
  it("reenviar la misma operación no duplica la reserva", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const a = await book(s, f, 1, "misma");
    const b = await book(s, f, 1, "misma");
    expect(b.result.replayed).toBe(true);
    expect(b.result.booking.id).toBe(a.result.booking.id);
  });
  it("informar la transferencia NO confirma ni cuenta como cobrado; verificarla confirma y registra el cobro", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const { result } = await book(s, f);
    const id = result.booking.id;
    await s.commit((ov, v) => P.reportTransfer(ov, v, ctx, id, "ABC-123"));
    let b = s.getSnapshot().dataset.bookings.find((x) => x.id === id)!;
    expect(b.status).toBe("PENDING");
    expect(b.paymentStatus).toBe("TRANSFER_REPORTED");
    expect(s.getSnapshot().dataset.payments.some((p) => p.bookingId === id)).toBe(false);
    await fails(s.commit((ov, v) => A.changeBookingStatus(ov, v, ctx, id, "CONFIRMED")), "TRANSFER_PENDING");
    await fails(s.commit((ov, v) => P.reportTransfer(ov, v, ctx, id, null)), "ALREADY_PROCESSED");
    await s.commit((ov, v) => P.confirmTransfer(ov, v, ctx, id, { receivedAmount: b.amountDue!, expectedVersion: b.version }));
    const view = s.getSnapshot().dataset;
    b = view.bookings.find((x) => x.id === id)!;
    expect(b.status).toBe("CONFIRMED");
    expect(b.paymentStatus).toBe("VERIFIED");
    expect(view.payments.filter((p) => p.bookingId === id)).toHaveLength(1);
    // saldo pendiente → el panel lo cobra y el jugador lo ve
    expect(P.trackingView(view, b, ctx.now).balance).toBe(b.priceAmount! - b.amountDue!);
    await s.commit((ov, v) => A.settleBalance(ov, v, ctx, id, "CASH"));
    const t = P.trackingView(s.getSnapshot().dataset, b, ctx.now);
    expect(t.fullyPaid).toBe(true);
  });
  it("importe distinto exige decisión explícita; rechazar libera el turno", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const { result } = await book(s, f);
    const b = result.booking;
    await fails(s.commit((ov, v) => P.confirmTransfer(ov, v, ctx, b.id, { receivedAmount: b.amountDue! - 100, expectedVersion: b.version })), "AMOUNT_MISMATCH");
    await s.commit((ov, v) => P.rejectTransfer(ov, v, ctx, b.id, "No llegó el dinero", b.version));
    const v = s.getSnapshot().dataset;
    expect(v.bookings.find((x) => x.id === b.id)!.status).toBe("REJECTED");
    expect(P.publicDayAvailability(v, f.court.id, b.operatingDate, f.duration, ctx.now).find((x) => x.startsAt.toISOString() === f.startsAt)!.available).toBe(true);
  });
  it("cancelar dentro del plazo libera el turno; fuera de plazo lo impide", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const { result } = await book(s, f);
    await s.commit((ov, v) => P.cancelByPlayer(ov, v, ctx, result.booking.id));
    expect(s.getSnapshot().dataset.bookings.find((x) => x.id === result.booking.id)!.status).toBe("CANCELLED");
    const g = free(s.getSnapshot().dataset, 1);
    const r2 = await book(s, g, 3);
    const bk = r2.result.booking;
    await s.commit((ov, v) => P.confirmTransfer(ov, v, ctx, bk.id, { receivedAmount: bk.amountDue!, expectedVersion: bk.version }));
    const late = { now: new Date(Date.parse(g.startsAt) - 60 * 60_000) };
    await fails(s.commit((ov, v) => P.cancelByPlayer(ov, v, late, r2.result.booking.id)), "CANCELLATION_WINDOW_CLOSED");
  });
  it("vencimientos: una pendiente vencida se marca EXPIRED y libera; una transferencia tardía nunca reconfirma", async () => {
    const s = store();
    const f = free(s.getSnapshot().dataset);
    const { result } = await book(s, f);
    const later = { now: new Date(Date.parse(result.booking.expiresAt!) + 60_000) };
    expect(P.hasOverdue(s.getSnapshot().dataset, later.now)).toBe(true);
    const late = await s.commit((ov, v) => P.reportTransfer(ov, v, later, result.booking.id, null));
    expect(late.result.status).toBe("late");
    const n = await s.commit((ov, v) => P.expireOverdue(ov, v, later));
    expect(n.result).toBeGreaterThanOrEqual(1);
    expect(s.getSnapshot().dataset.bookings.find((x) => x.id === result.booking.id)!.status).toBe("EXPIRED");
    expect((await s.commit((ov, v) => P.expireOverdue(ov, v, later))).result).toBe(0);
  });
  it("límites: máximo 2 reservas sin pagar por jugador", async () => {
    const s = store();
    const v0 = s.getSnapshot().dataset;
    await book(s, free(v0, 0), 5);
    await book(s, free(s.getSnapshot().dataset, 1), 5);
    await fails(book(s, free(s.getSnapshot().dataset, 2), 5), "HOLD_LIMIT");
  });
  it("una cancha desactivada desaparece de la oferta pública y conserva su historial; los feriados cierran el día", async () => {
    const s = store();
    const v0 = s.getSnapshot().dataset;
    const f = free(v0);
    const { result } = await book(s, f);
    await s.commit((ov, v) => A.archiveCourt(ov, v, ctx, f.court.id));
    const v = s.getSnapshot().dataset;
    expect(P.publicCourts(v).some((c) => c.id === f.court.id)).toBe(false);
    expect(v.bookings.some((b) => b.id === result.booking.id)).toBe(true);
    const ex = v.exceptions.find((e) => e.kind === "CLOSED" && e.courtId === null && e.date > "2026-12-09")!;
    const other = P.publicCourts(v)[0]!;
    expect(P.publicDayAvailability(v, other.id, ex.date, other.allowedDurations[0]!, ctx.now).some((x) => x.available)).toBe(false);
  });
  it("un cambio de precio del panel se ve en la oferta pública", async () => {
    const s = store();
    const court = P.publicCourts(s.getSnapshot().dataset)[0]!;
    await s.commit((ov, v) => A.setCourtPrices(ov, v, ctx, court.id, 123_400, []));
    const v = s.getSnapshot().dataset;
    const slot = P.publicDayAvailability(v, court.id, free(v).startsAt.slice(0, 10), court.allowedDurations[0]!, ctx.now).find((x) => x.price !== null)!;
    expect(slot.price).toBe(Math.round(123_400 * court.allowedDurations[0]! / 60));
  });
});
