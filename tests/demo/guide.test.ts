import { describe, expect, it } from "vitest";
import * as A from "@/demo/domain/mutations";
import * as P from "@/demo/domain/public";
import { DEMO_STORAGE_PREFIX } from "@/demo/constants";
import { COMMERCIAL_CONTACT_URL, commercialHref } from "@/demo/guide/contact";
import { pickGuidedSlot } from "@/demo/guide/slots";
import { GUIDE_STORAGE_KEY, canResume, clearGuideState, exitTour, goToStep, initialGuideState, loadGuideState, markModule, markStage, mergeRefs, resetGuideOnly, saveGuideState, setMode, startTour } from "@/demo/guide/state";
import { MAIN_STAGES, MAIN_TOUR, MODULES, getTour, moduleForPath } from "@/demo/guide/tours";
import type { GuideCtx, GuideRefs } from "@/demo/guide/types";
import { fixedClock } from "@/demo/store/clock";
import { DemoStore } from "@/demo/store/store";
import { FakeStorage, fakeLocks } from "./helpers";

const mkStore = (iso: string) => { const clock = fixedClock(iso); const s = new DemoStore({ storage: new FakeStorage(), clock, locks: fakeLocks(), writerId: "t" }); s.init(); return { s, clock }; };
const ctxOf = (s: DemoStore, now: Date, refs: GuideRefs = {}, path = "/demo/panel", search = ""): GuideCtx => ({ view: s.getSnapshot().dataset, now, refs, path, search: new URLSearchParams(search), exported: false });
const step = (id: string) => MAIN_TOUR.steps.find((x) => x.id === id)!;

describe("estado de la guía", () => {
  it("vive bajo el prefijo de la demo (el reinicio completo la borra) y no toca la clave del producto real", () => {
    expect(GUIDE_STORAGE_KEY.startsWith(DEMO_STORAGE_PREFIX)).toBe(true);
    expect(GUIDE_STORAGE_KEY).not.toBe(`${DEMO_STORAGE_PREFIX}v1`);
  });
  it("guarda y recupera; un estado dañado o desconocido vuelve al inicial sin lanzar", () => {
    const st = new FakeStorage();
    let s = startTour(initialGuideState(), "main");
    s = markStage(goToStep(s, 4), "inicio");
    s = mergeRefs(s, { playerCode: "ABC123" });
    saveGuideState(s, st);
    expect(loadGuideState(st)).toEqual(s);
    st.setItem(GUIDE_STORAGE_KEY, "{no es json");
    expect(loadGuideState(st)).toEqual(initialGuideState());
    st.setItem(GUIDE_STORAGE_KEY, JSON.stringify({ ...s, tour: "otra:cosa" }));
    expect(loadGuideState(st)).toEqual(initialGuideState());
    st.throwOnAccess = true;
    expect(loadGuideState(st)).toEqual(initialGuideState());
    expect(() => saveGuideState(s, st)).not.toThrow();
    expect(st.clearCalls).toBe(0);
  });
  it("pausar, retomar y salir conservan el avance; reiniciar solo la guía borra progreso pero no la preferencia de exploración", () => {
    let s = startTour(initialGuideState(), "main");
    s = markStage(goToStep(s, 3), "inicio");
    s = setMode(s, "paused");
    expect(canResume(s)).toBe(true);
    s = setMode(s, "running");
    s = exitTour({ ...s, free: false });
    expect(s.mode).toBe("idle");
    expect(s.step).toBe(3);
    expect(canResume(s)).toBe(true);
    const r = resetGuideOnly({ ...s, free: true });
    expect(r).toEqual({ ...initialGuideState(), free: true });
    expect(markModule(initialGuideState(), "inicio").modulesDone).toEqual(["inicio"]);
  });
  it("guardar el estado inicial no deja basura y clearGuideState quita la clave", () => {
    const st = new FakeStorage();
    saveGuideState(initialGuideState(), st);
    clearGuideState(st);
    expect(st.data.has(GUIDE_STORAGE_KEY)).toBe(false);
  });
});

describe("recorridos", () => {
  it("el recorrido principal cubre las 12 etapas, con ids únicos y textos comerciales", () => {
    const ids = MAIN_TOUR.steps.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(MAIN_TOUR.steps.map((x) => x.stage))).toEqual(new Set(MAIN_STAGES.map((x) => x.id)));
    for (const x of MAIN_TOUR.steps) { expect(x.title.length).toBeGreaterThan(3); expect(x.body.length).toBeLessThan(260); }
    expect(step("cli-1").body).toContain("historial de reservas");
    expect(step("fin-end").title).toBe("¡Ya conocés TURNUP!");
  });
  it("hay una guía por cada apartado pedido, con cuatro pasos (para qué sirve, qué puede hacer, beneficio, cómo)", () => {
    expect(MODULES.map((m) => m.id)).toEqual(["inicio", "calendario", "reservas", "fijos", "transferencias", "incidencias", "clientes", "canchas", "finanzas", "estadisticas", "comunicaciones", "config", "exportaciones", "publica", "seguimiento"]);
    for (const m of MODULES) { const t = getTour(`module:${m.id}`)!; expect(t.steps).toHaveLength(4); }
    expect(getTour("module:no-existe")).toBeNull();
  });
  it("cada pantalla del panel y la pública tiene su guía contextual", () => {
    expect(moduleForPath("/demo/panel")).toBe("inicio");
    expect(moduleForPath("/demo/panel/reservas/fijos")).toBe("fijos");
    expect(moduleForPath("/demo/panel/reservas/abc")).toBe("reservas");
    expect(moduleForPath("/demo/panel/transferencias", new URLSearchParams("estado=incidencias"))).toBe("incidencias");
    expect(moduleForPath("/demo/complejo")).toBe("publica");
    expect(moduleForPath("/demo/reserva/XYZ")).toBe("seguimiento");
    expect(moduleForPath("/demo")).toBeNull();
  });
  it("sin canal comercial verificado, el botón final usa la página oficial existente y no inventa destinos", () => {
    expect(COMMERCIAL_CONTACT_URL).toBeNull();
    expect(commercialHref()).toBe("/para-complejos");
  });
});

describe("turno guiado: respeta la grilla real y no depende del día de la semana", () => {
  // 14 días seguidos: incluye lunes a domingo, con distintas aperturas (domingo abre a las 09:00; viernes y sábado cierran de madrugada).
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 7 + i, 15, 0, 0)).toISOString());
  it.each(days)("%s: hay turno, es válido y la reserva manual se crea sin INVALID_SLOT", async (iso) => {
    const { s, clock } = mkStore(iso);
    const now = clock.now();
    const slot = pickGuidedSlot(s.getSnapshot().dataset, now)!;
    expect(slot).toBeTruthy();
    const c0 = ctxOf(s, now, { baseIds: s.getSnapshot().dataset.bookings.map((b) => b.id), slot });
    expect(step("man-1").done!(c0)).toBe(false);
    const court = s.getSnapshot().dataset.courts.find((c) => c.id === slot.courtId)!;
    const startsAt = new Date(`${slot.date}T${slot.time}:00-03:00`);
    const { result } = await s.commit((ov, v, ctx) => A.createManualBooking(ov, v, ctx, { courtId: court.id, startsAt, durationMinutes: court.allowedDurations.includes(90) ? 90 : court.allowedDurations[0]!, customer: { name: "Cliente de ejemplo", phone: "DEMO 4821", email: "" } }));
    const c1 = ctxOf(s, now, c0.refs);
    expect(step("man-1").done!(c1)).toBe(true);
    expect(step("man-1").onDone!(c1)).toEqual({ adminCode: result.code });
  });
  it("si la agenda está completa se explica y se puede omitir (nunca queda atrapado)", () => {
    const { s, clock } = mkStore("2026-12-09T15:00:00Z");
    const view = { ...s.getSnapshot().dataset, courts: [] };
    const c = { ...ctxOf(s, clock.now()), view };
    expect(pickGuidedSlot(view, clock.now())).toBeNull();
    expect(step("cal-2").blocked!(c)).toMatch(/omitir este paso/);
    expect(step("cal-2").target).toBeTypeOf("function");
  });
});

describe("avance por resultado real (no por clics)", () => {
  it("jugador → administrador → saldo: cada paso avanza solo cuando el estado de la demo lo confirma", async () => {
    const { s, clock } = mkStore("2026-12-09T15:00:00Z");
    const now = clock.now();
    const ids0 = s.getSnapshot().dataset.bookings.map((b) => b.id);
    let refs: GuideRefs = { baseIds: ids0 };
    expect(step("pub-5").done!(ctxOf(s, now, refs))).toBe(false);

    const court = P.publicCourts(s.getSnapshot().dataset)[0]!;
    const slot = P.publicDayAvailability(s.getSnapshot().dataset, court.id, "2026-12-14", court.allowedDurations[0]!, now).find((x) => x.available)!;
    const { result } = await s.commit((ov, v, ctx) => P.createOnlineBooking(ov, v, ctx, { courtId: court.id, startsAt: slot.startsAt, durationMinutes: court.allowedDurations[0]!, customer: { name: "Jugador Demo", phone: "DEMO 771", email: "j@example.com" }, idempotencyKey: "guia-1" }));
    const id = result.booking.id;
    // Una reserva MANUAL no cuenta como la del jugador (distingue origen).
    expect(step("man-1").done!(ctxOf(s, now, refs))).toBe(false);
    expect(step("pub-5").done!(ctxOf(s, now, refs))).toBe(true);
    refs = { ...refs, ...step("pub-5").onDone!(ctxOf(s, now, refs)) };
    expect(refs.playerCode).toBe(result.booking.code);

    expect(step("pub-6").done!(ctxOf(s, now, refs))).toBe(false);
    await s.commit((ov, v, ctx) => P.reportTransfer(ov, v, ctx, id, "OPER-1"));
    expect(step("pub-6").done!(ctxOf(s, now, refs))).toBe(true);

    // Informar no es verificar: la etapa 5 todavía no avanza.
    expect(step("tr-2").done!(ctxOf(s, now, refs))).toBe(false);
    const b = s.getSnapshot().dataset.bookings.find((x) => x.id === id)!;
    await s.commit((ov, v, ctx) => P.confirmTransfer(ov, v, ctx, id, { receivedAmount: b.amountDue!, expectedVersion: b.version }));
    expect(step("tr-2").done!(ctxOf(s, now, refs))).toBe(true);

    // La seña NO cuenta como saldo: la etapa 6 espera el cobro del resto.
    expect(step("sal-2").done!(ctxOf(s, now, refs))).toBe(false);
    await s.commit((ov, v, ctx) => A.settleBalance(ov, v, ctx, id, "CASH"));
    expect(step("sal-2").done!(ctxOf(s, now, refs))).toBe(true);
    const pays = s.getSnapshot().dataset.payments.filter((p) => p.bookingId === id);
    expect(pays.reduce((a, p) => a + p.amount, 0)).toBe(b.priceAmount);
  });
  it("si la reserva guiada desaparece, el paso se bloquea con alternativa y explicación", () => {
    const { s, clock } = mkStore("2026-12-09T15:00:00Z");
    const c = ctxOf(s, clock.now(), { playerCode: "NOEXISTE" });
    expect(step("tr-1").blocked!(c)).toMatch(/Podés omitir el paso/);
    const alt = step("tr-1").alternative!;
    expect(alt.label).toMatch(/otra transferencia/i);
    const patch = alt.refs!(c);
    expect(patch === null || typeof patch.playerCode === "string").toBe(true);
    // Ahora la verificación vive en el detalle de la reserva (sección fija), no en la cola.
    expect(step("tr-1").target).toBe('[data-tour="booking-transfer"]');
    expect(step("tr-1").route!(c)).toBeNull();
  });
  it("la exportación avanza solo cuando se descarga un archivo", () => {
    const { s, clock } = mkStore("2026-12-09T15:00:00Z");
    expect(step("exp-1").done!(ctxOf(s, clock.now()))).toBe(false);
    expect(step("exp-1").done!({ ...ctxOf(s, clock.now()), exported: true })).toBe(true);
  });
});
