import { describe, expect, it } from "vitest";
import * as A from "@/demo/domain/mutations";
import { daySlots, windowsOn } from "@/demo/domain/availability";
import { isDemoError } from "@/demo/domain/errors";
import { checkIntegrity } from "@/demo/domain/integrity";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import type { DemoDataset } from "@/demo/types";
import { FakeStorage, fakeLocks } from "./helpers";

const clock = fixedClock("2026-12-09T15:00:00Z");
const store = () => { const s = new DemoStore({ storage: new FakeStorage(), clock, locks: fakeLocks(), writerId: "t" }); s.init(); return s; };
const ctx = { now: clock.now() };
const cust = { name: "Cliente Demo", phone: "DEMO 9001", email: "demo9001@example.com" };
async function run<R>(s: DemoStore, fn: (ov: Parameters<Parameters<DemoStore["commit"]>[0]>[0], v: DemoDataset) => R) {
  const r = await s.commit((ov, v) => fn(ov, v));
  return { view: r.snapshot.dataset, result: r.result };
}
const fails = async (p: Promise<unknown>, code: string) => { try { await p; } catch (e) { expect(isDemoError(e) && e.code).toBe(code); return; } throw new Error("debía fallar con " + code); };

describe("feriados, horarios especiales y bloqueos", () => {
  it("el dataset trae un cierre, un horario especial y dos bloqueos, sin reservas dentro de ellos", () => {
    const v = store().getSnapshot().dataset;
    expect(v.exceptions.map((e) => e.kind).sort()).toEqual(["CLOSED", "CLOSED", "SPECIAL_HOURS"]);
    expect(v.blocks).toHaveLength(2);
    expect(checkIntegrity(v, { max: 5 })).toEqual([]);
    const closed = v.exceptions.find((e) => e.kind === "CLOSED" && e.date > "2026-12-09")!;
    expect(v.bookings.filter((b) => b.operatingDate === closed.date && ["PENDING", "CONFIRMED", "COMPLETED"].includes(b.status))).toEqual([]);
  });

  it("un cierre del complejo no ofrece turnos y un horario especial reemplaza el semanal", () => {
    const v = store().getSnapshot().dataset;
    const court = v.courts.find((c) => c.isActive)!;
    const closed = v.exceptions.find((e) => e.kind === "CLOSED" && e.date > "2026-12-09")!;
    expect(windowsOn(v, court, closed.date)).toEqual([]);
    expect(daySlots(v, court, closed.date, ctx.now)).toEqual([]);
    const special = v.exceptions.find((e) => e.kind === "SPECIAL_HOURS")!;
    expect(windowsOn(v, court, special.date)).toEqual([{ openMinute: 600, closeMinute: 1200 }]);
  });

  it("no se puede reservar ni reprogramar sobre un cierre ni un bloqueo", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const closed = v.exceptions.find((e) => e.kind === "CLOSED" && e.date > "2026-12-09")!;
    const court = v.courts.find((c) => c.isActive)!;
    const base = daySlots(v, court, "2026-12-15", ctx.now).find((x) => !x.booking)!;
    const noonOnClosed = new Date(Date.parse(`${closed.date}T20:00:00-03:00`));
    await fails(run(s, (ov, vw) => A.createManualBooking(ov, vw, ctx, { courtId: court.id, startsAt: noonOnClosed, durationMinutes: court.allowedDurations[0]!, customer: cust })), "INVALID_SLOT");
    // Bloqueo de Pádel 3 el 14/12 12–16.
    const bl = v.blocks.find((b) => b.reason === "Mantenimiento de vidrios")!;
    const padel3 = v.courts.find((c) => c.id === bl.courtId)!;
    const inside = daySlots(v, padel3, "2026-12-14", ctx.now).find((x) => x.block);
    expect(inside).toBeTruthy();
    await fails(run(s, (ov, vw) => A.createManualBooking(ov, vw, ctx, { courtId: padel3.id, startsAt: inside!.startsAt, durationMinutes: padel3.allowedDurations[0]!, customer: cust })), "SLOT_UNAVAILABLE");
    // Reprogramar una reserva existente a un horario bloqueado también falla.
    const { result: b } = await run(s, (ov, vw) => A.createManualBooking(ov, vw, ctx, { courtId: padel3.id, startsAt: base.startsAt, durationMinutes: padel3.allowedDurations[0]!, customer: cust }));
    await fails(run(s, (ov, vw) => A.rescheduleBooking(ov, vw, ctx, b.id, { courtId: padel3.id, startsAt: inside!.startsAt }, b.version)), "SLOT_UNAVAILABLE");
  });

  it("crear un cierre avisa de las reservas que quedan afuera y NO las modifica; quitarlo restablece el horario", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const target = v.bookings.find((b) => b.status === "CONFIRMED" && Date.parse(b.startsAt) > ctx.now.getTime() && !v.exceptions.some((e) => e.date === b.operatingDate))!;
    const r = await run(s, (ov, vw) => A.createException(ov, vw, ctx, { courtId: null, date: target.operatingDate, kind: "CLOSED", openMinute: null, closeMinute: null, reason: "Feriado de prueba" }));
    expect(r.result.conflicts.count).toBeGreaterThan(0);
    expect(r.view.bookings.find((b) => b.id === target.id)!.status).toBe("CONFIRMED");
    const court = r.view.courts.find((c) => c.id === target.courtId)!;
    expect(daySlots(r.view, court, target.operatingDate, ctx.now)).toEqual([]);
    const back = await run(s, (ov, vw) => A.deleteException(ov, vw, ctx, r.result.id));
    expect(daySlots(back.view, court, target.operatingDate, ctx.now).length).toBeGreaterThan(0);
    await fails(run(s, (ov, vw) => A.deleteException(ov, vw, ctx, "no-existe")), "NOT_FOUND");
  });

  it("valida horario especial y motivo; el cierre de una sola cancha no afecta a las demás", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const [c1, c2] = v.courts.filter((c) => c.isActive);
    await fails(run(s, (ov, vw) => A.createException(ov, vw, ctx, { courtId: null, date: "2026-12-30", kind: "SPECIAL_HOURS", openMinute: 900, closeMinute: 600, reason: "Mal horario" })), "VALIDATION_ERROR");
    await fails(run(s, (ov, vw) => A.createException(ov, vw, ctx, { courtId: null, date: "2026-12-30", kind: "CLOSED", openMinute: null, closeMinute: null, reason: "x" })), "VALIDATION_ERROR");
    const r = await run(s, (ov, vw) => A.createException(ov, vw, ctx, { courtId: c1!.id, date: "2026-12-30", kind: "CLOSED", openMinute: null, closeMinute: null, reason: "Cancha en obra" }));
    expect(windowsOn(r.view, r.view.courts.find((c) => c.id === c1!.id)!, "2026-12-30")).toEqual([]);
    expect(windowsOn(r.view, r.view.courts.find((c) => c.id === c2!.id)!, "2026-12-30").length).toBeGreaterThan(0);
  });

  it("bloqueos: no se superponen con reservas ni con otros bloqueos, validan fechas y se pueden quitar", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const court = v.courts.find((c) => c.isActive)!;
    const booking = v.bookings.find((b) => b.courtId === court.id && b.status === "CONFIRMED" && Date.parse(b.startsAt) > ctx.now.getTime())!;
    const mk = (startsAt: Date, endsAt: Date, courtId = court.id) => (ov: never, vw: DemoDataset) => A.createBlock(ov, vw, ctx, { courtId, startsAt, endsAt, reason: "Evento privado" });
    await fails(run(s, mk(new Date(booking.startsAt), new Date(booking.endsAt)) as never), "BLOCK_CONFLICT");
    await fails(run(s, mk(new Date("2026-12-01T10:00:00Z"), new Date("2026-12-01T12:00:00Z")) as never), "SLOT_IN_PAST");
    await fails(run(s, mk(new Date("2026-12-20T12:00:00Z"), new Date("2026-12-20T11:00:00Z")) as never), "VALIDATION_ERROR");
    const bl = v.blocks[0]!;
    await fails(run(s, mk(new Date(bl.startsAt), new Date(bl.endsAt), bl.courtId) as never), "BLOCK_CONFLICT");
    const ok = await run(s, mk(new Date("2026-12-30T22:00:00Z"), new Date("2026-12-31T02:00:00Z")) as never);
    expect(ok.view.blocks.some((b) => b.id === (ok.result as { id: string }).id)).toBe(true);
    const gone = await run(s, (ov, vw) => A.deleteBlock(ov, vw, ctx, (ok.result as { id: string }).id));
    expect(gone.view.blocks).toHaveLength(2);
  });

  it("un bloqueo nuevo ocupa el turno para reservas (y al quitarlo vuelve a estar libre)", async () => {
    const s = store();
    const v = s.getSnapshot().dataset;
    const court = v.courts.find((c) => c.isActive)!;
    const slot = daySlots(v, court, "2026-12-16", ctx.now).find((x) => !x.booking && !x.block)!;
    const blk = await run(s, (ov, vw) => A.createBlock(ov, vw, ctx, { courtId: court.id, startsAt: slot.startsAt, endsAt: slot.endsAt, reason: "Torneo" }));
    expect(daySlots(blk.view, court, "2026-12-16", ctx.now).find((x) => x.startsAt.getTime() === slot.startsAt.getTime())!.block).toBeTruthy();
    await fails(run(s, (ov, vw) => A.createManualBooking(ov, vw, ctx, { courtId: court.id, startsAt: slot.startsAt, durationMinutes: court.allowedDurations[0]!, customer: cust })), "SLOT_UNAVAILABLE");
    await run(s, (ov, vw) => A.deleteBlock(ov, vw, ctx, blk.result.id));
    const ok = await run(s, (ov, vw) => A.createManualBooking(ov, vw, ctx, { courtId: court.id, startsAt: slot.startsAt, durationMinutes: court.allowedDurations[0]!, customer: cust }));
    expect(ok.result.status).toBe("CONFIRMED");
  });

  it("la persistencia conserva las excepciones y bloqueos del visitante y lee estados anteriores sin esas colecciones", async () => {
    const storage = new FakeStorage();
    const a = new DemoStore({ storage, clock, locks: fakeLocks(), writerId: "a" }); a.init();
    await a.commit((ov, vw) => A.createException(ov, vw, ctx, { courtId: null, date: "2026-12-30", kind: "CLOSED", openMinute: null, closeMinute: null, reason: "Cierre persistente" }));
    const b = new DemoStore({ storage, clock, locks: fakeLocks(), writerId: "b" }); b.init();
    expect(b.getSnapshot().dataset.exceptions.some((e) => e.reason === "Cierre persistente")).toBe(true);
    // Estado guardado por la versión 1 (sin `exceptions` ni `blocks`): se migra sin perder cambios.
    const key = [...storage.data.keys()].find((k) => k === "turnup-demo:v1")!;
    const raw = JSON.parse(storage.data.get(key)!);
    raw.schemaVersion = 1; delete raw.overlay.exceptions; delete raw.overlay.blocks;
    storage.data.set(key, JSON.stringify(raw));
    const c = new DemoStore({ storage, clock, locks: fakeLocks(), writerId: "c" }); c.init();
    expect(c.getSnapshot().dataset.blocks).toHaveLength(2);
  });
});
