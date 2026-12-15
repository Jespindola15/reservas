import { describe, expect, it, vi } from "vitest";
import { DEMO_CORRUPT_BACKUP_KEY, DEMO_SCHEMA_VERSION, DEMO_STORAGE_KEY } from "@/demo/constants";
import { checkIntegrity } from "@/demo/domain/integrity";
import { bookingFinancial, paymentsByBooking } from "@/demo/domain/finance";
import { fixedClock } from "@/demo/store/clock";
import { nextId, overlayIsEmpty, putEntity, removeEntity } from "@/demo/store/overlay";
import { DemoStore } from "@/demo/store/store";
import type { DemoBooking } from "@/demo/types";
import { FakeStorage, fakeLocks } from "./helpers";

const T0 = "2026-12-09T15:00:00Z"; // 12:00 en Argentina

function mk(storage: FakeStorage | null, clock = fixedClock(T0), opts: { locks?: ReturnType<typeof fakeLocks> | null; writerId?: string } = {}) {
  return new DemoStore({ storage, clock, locks: opts.locks === undefined ? fakeLocks() : opts.locks, writerId: opts.writerId });
}

/** Una reserva nueva del visitante en un horario libre. */
function newBooking(store: DemoStore, ov: Parameters<Parameters<DemoStore["commit"]>[0]>[0], view: ReturnType<DemoStore["getSnapshot"]>["dataset"], day = "2026-12-20", hour = 7): DemoBooking {
  const court = view.courts.find((c) => c.isActive)!;
  const customer = view.customers[0]!;
  void store;
  const startsAt = new Date(`${day}T${String(hour + 3).padStart(2, "0")}:00:00Z`);
  const b: DemoBooking = {
    id: nextId(ov, "bk"), code: `V${String(ov.idSeq).padStart(7, "0")}`, courtId: court.id, customerId: customer.id, status: "CONFIRMED", source: "MANUAL", origin: null,
    startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 90 * 60_000).toISOString(), operatingDate: day, durationMinutes: 90,
    priceAmount: 4_000_000, currency: "ARS", customerName: customer.name, customerPhone: customer.phone, customerEmail: customer.email,
    notes: null, internalNotes: null, expiresAt: null, confirmedAt: T0, cancelledAt: null, cancelReason: null, seriesId: null, paymentStatus: null, amountDue: null,
    transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null, createdAt: T0, updatedAt: T0, version: 1,
  };
  putEntity(ov, "bookings", b);
  return b;
}

describe("persistencia", () => {
  it("primer arranque: persiste solo receta + overlay vacío (estado diminuto), con versión, semilla y fecha base", () => {
    const st = new FakeStorage();
    const snap = mk(st).init();
    expect(snap.initOutcome).toBe("fresh");
    const saved = JSON.parse(st.data.get(DEMO_STORAGE_KEY)!);
    expect(saved).toMatchObject({ schemaVersion: DEMO_SCHEMA_VERSION, baseDate: "2026-12-09", rev: 1 });
    expect(typeof saved.seed).toBe("number");
    expect(st.data.get(DEMO_STORAGE_KEY)!.length).toBeLessThan(1000);
    expect(snap.dataset.bookings.length).toBeGreaterThan(3000);
    expect(snap.storageMode).toBe("local");
  });

  it("los cambios del visitante se guardan y sobreviven a una recarga con los mismos ids", async () => {
    const st = new FakeStorage();
    const a = mk(st); a.init();
    let id = "";
    await a.commit((ov, view) => { id = newBooking(a, ov, view).id; });
    const b = mk(st, fixedClock(T0), { writerId: "otra" }); const snap = b.init();
    expect(snap.initOutcome).toBe("restored");
    expect(snap.dataset.bookings.find((x) => x.id === id)).toBeTruthy();
    expect(snap.dataset.bookings).toHaveLength(a.getSnapshot().dataset.bookings.length);
    expect(checkIntegrity(snap.dataset)).toEqual([]);
  });

  it("editar y eliminar entidades del dataset base se persiste como overlay (el base no se muta)", async () => {
    const st = new FakeStorage(); const s = mk(st); const first = s.init();
    const baseBooking = first.dataset.bookings.find((b) => b.status === "CONFIRMED")!;
    await s.commit((ov) => { putEntity(ov, "bookings", { ...baseBooking, status: "CANCELLED", cancelledAt: T0, cancelReason: "Prueba" }); });
    const gone = first.dataset.payments[0]!;
    await s.commit((ov) => { removeEntity(ov, "payments", gone.id); });
    const re = mk(st, fixedClock(T0), { writerId: "x" }).init();
    expect(re.dataset.bookings.find((b) => b.id === baseBooking.id)!.status).toBe("CANCELLED");
    expect(re.dataset.payments.find((p) => p.id === gone.id)).toBeUndefined();
    expect(first.dataset.bookings.find((b) => b.id === baseBooking.id)!.status).toBe("CONFIRMED"); // snapshot anterior intacto
  });

  it("un pago nuevo cambia el estado financiero de la reserva", async () => {
    const st = new FakeStorage(); const s = mk(st); const snap = s.init();
    const b = snap.dataset.bookings.find((x) => x.status === "CONFIRMED" && x.startsAt > T0 && !snap.dataset.payments.some((p) => p.bookingId === x.id))!;
    await s.commit((ov) => { putEntity(ov, "payments", { id: nextId(ov, "pay"), bookingId: b.id, kind: "DEPOSIT", method: "CASH", amount: 100_000, note: null, paidAt: T0, recordedBy: null }); });
    const after = s.getSnapshot().dataset;
    expect(bookingFinancial(b, paymentsByBooking(after).get(b.id)).key).toBe("DEPOSIT");
  });

  it("si el mutador lanza, no se escribe nada", async () => {
    const st = new FakeStorage(); const s = mk(st); s.init();
    const before = st.data.get(DEMO_STORAGE_KEY);
    await expect(s.commit(() => { throw new Error("validación"); })).rejects.toThrow("validación");
    expect(st.data.get(DEMO_STORAGE_KEY)).toBe(before);
  });
});

describe("reinicio", () => {
  it("borra SOLO las claves de la demo (nunca clear()) y regenera con la fecha actual", async () => {
    const st = new FakeStorage();
    st.data.set("turnup-real:session", "no-tocar"); st.data.set("otra-app", "x");
    const clock = fixedClock(T0);
    const s = mk(st, clock); s.init();
    await s.commit((ov, view) => { newBooking(s, ov, view); });
    st.data.set(DEMO_CORRUPT_BACKUP_KEY, "viejo");
    clock.set("2026-12-14T15:00:00Z");
    const snap = await s.reset();
    expect(st.clearCalls).toBe(0);
    expect(st.data.get("turnup-real:session")).toBe("no-tocar");
    expect(st.data.get("otra-app")).toBe("x");
    expect(st.data.has(DEMO_CORRUPT_BACKUP_KEY)).toBe(false);
    expect(snap.persisted.baseDate).toBe("2026-12-14");
    expect(overlayIsEmpty(snap.persisted.overlay)).toBe(true);
    expect(snap.persisted.rev).toBeGreaterThan(1);
  });
});

describe("cambio de día y zona horaria de Argentina", () => {
  it("volver otro día conserva reservas, pagos y modificaciones (no regenera con otra fecha)", async () => {
    const st = new FakeStorage(); const c1 = fixedClock(T0);
    const s1 = mk(st, c1); s1.init();
    let id = "";
    await s1.commit((ov, view) => { id = newBooking(s1, ov, view).id; });
    const s2 = mk(st, fixedClock("2026-12-12T15:00:00Z"), { writerId: "otro-dia" }); const snap = s2.init();
    expect(snap.persisted.baseDate).toBe("2026-12-09");
    expect(snap.daysSinceBase).toBe(3);
    expect(snap.dataset.bookings.find((b) => b.id === id)).toBeTruthy();
    expect(snap.isStale).toBe(false);
  });
  it("pasados 30 días sugiere reiniciar (sin borrar nada solo)", async () => {
    const st = new FakeStorage(); mk(st).init();
    const late = mk(st, fixedClock("2027-01-20T15:00:00Z"), { writerId: "tarde" }); const snap = late.init();
    expect(snap.isStale).toBe(true);
    expect(snap.warnings).toContain("stale_dataset");
    expect(snap.persisted.baseDate).toBe("2026-12-09");
  });
  it("refreshClock detecta el cambio de día sin recargar", () => {
    const st = new FakeStorage(); const clock = fixedClock(T0); const s = mk(st, clock); s.init();
    clock.set("2027-02-01T15:00:00Z");
    expect(s.refreshClock().warnings).toContain("stale_dataset");
  });
  it("'hoy' se calcula en hora argentina: 02:30 UTC del 10/12 todavía es 9/12", () => {
    expect(fixedClock("2026-12-10T02:30:00Z").today()).toBe("2026-12-09");
    expect(fixedClock("2026-12-10T03:00:00Z").today()).toBe("2026-12-10");
    const st = new FakeStorage(); const snap = mk(st, fixedClock("2026-12-10T02:30:00Z")).init();
    expect(snap.persisted.baseDate).toBe("2026-12-09");
  });
});

describe("datos corruptos y versiones", () => {
  const bad = ["{no es json", "[]", JSON.stringify({ schemaVersion: 1 }), JSON.stringify({ schemaVersion: 1, seed: 1, baseDate: "2026-12-09", rev: 1, savedAt: "", writerId: "w", overlay: { bookings: { a: { id: "OTRO" } } } })];
  for (const raw of bad) {
    it(`estado ilegible (${raw.slice(0, 22)}…) ⇒ se reinicia, con aviso y copia de respaldo`, () => {
      const st = new FakeStorage(); st.data.set(DEMO_STORAGE_KEY, raw);
      const snap = mk(st).init();
      expect(snap.initOutcome).toBe("recovered");
      expect(snap.warnings).toContain("data_recovered");
      expect(st.data.get(DEMO_CORRUPT_BACKUP_KEY)).toBe(raw);
      expect(JSON.parse(st.data.get(DEMO_STORAGE_KEY)!).schemaVersion).toBe(DEMO_SCHEMA_VERSION);
    });
  }
  it("overlay con referencias rotas (integridad) ⇒ se recupera en vez de mostrar datos inconsistentes", () => {
    const st = new FakeStorage(); mk(st).init();
    const saved = JSON.parse(st.data.get(DEMO_STORAGE_KEY)!);
    saved.overlay.bookings = { "v-bk-1": { id: "v-bk-1", courtId: "no-existe", customerId: "no", startsAt: "2026-12-20T10:00:00Z", endsAt: "2026-12-20T11:30:00Z", durationMinutes: 90, status: "CONFIRMED", code: "AAAA1111", priceAmount: 1 } };
    st.data.set(DEMO_STORAGE_KEY, JSON.stringify(saved));
    const snap = mk(st, fixedClock(T0), { writerId: "n" }).init();
    expect(snap.initOutcome).toBe("recovered");
  });
  it("versión futura: no se sobrescribe, la demo corre en memoria y avisa", () => {
    const st = new FakeStorage(); mk(st).init();
    const saved = JSON.parse(st.data.get(DEMO_STORAGE_KEY)!); saved.schemaVersion = 99;
    const raw = JSON.stringify(saved); st.data.set(DEMO_STORAGE_KEY, raw);
    const snap = mk(st, fixedClock(T0), { writerId: "n" }).init();
    expect(snap.initOutcome).toBe("incompatible");
    expect(snap.storageMode).toBe("memory");
    expect(snap.warnings).toContain("incompatible_version");
    expect(st.data.get(DEMO_STORAGE_KEY)).toBe(raw);
  });
});

describe("límites de almacenamiento", () => {
  it("sin localStorage disponible: funciona en memoria con aviso", async () => {
    const s = mk(null); const snap = s.init();
    expect(snap.storageMode).toBe("memory");
    expect(snap.warnings).toContain("storage_unavailable");
    await s.commit((ov, view) => { newBooking(s, ov, view); });
    expect(s.getSnapshot().dataset.bookings.length).toBe(snap.dataset.bookings.length + 1);
  });
  it("acceso bloqueado (SecurityError) ⇒ memoria", () => {
    const st = new FakeStorage(); st.throwOnAccess = true;
    const snap = mk(st).init();
    expect(snap.storageMode).toBe("memory");
    expect(snap.dataset.bookings.length).toBeGreaterThan(3000);
  });
  it("cuota excedida al guardar: no se pierde el cambio (queda en memoria) y se avisa", async () => {
    const st = new FakeStorage(); const s = mk(st); s.init();
    st.quota = 200; // ya no entra nada más
    await s.commit((ov, view) => { newBooking(s, ov, view); });
    const snap = s.getSnapshot();
    expect(snap.storageMode).toBe("memory");
    expect(snap.warnings).toContain("storage_full");
    expect(snap.dataset.bookings.some((b) => b.id.startsWith("v-bk-"))).toBe(true);
  });
  it("muchos cambios mantienen el estado persistido acotado (solo se guarda el overlay)", async () => {
    const st = new FakeStorage(); const s = mk(st); s.init();
    await s.commit((ov, view) => {
      for (let i = 0; i < 100; i++) newBooking(s, ov, view, `2027-01-${String(1 + (i % 28)).padStart(2, "0")}`, 7);
    });
    expect(st.data.get(DEMO_STORAGE_KEY)!.length).toBeLessThan(120_000);
  });
});

describe("varias pestañas", () => {
  it("con Web Locks: escrituras simultáneas de dos pestañas NO se pisan", async () => {
    const st = new FakeStorage(); const locks = fakeLocks();
    const a = mk(st, fixedClock(T0), { locks, writerId: "A" }); a.init();
    const b = mk(st, fixedClock(T0), { locks, writerId: "B" }); b.init();
    const ids: string[] = [];
    await Promise.all([
      a.commit((ov, view) => { ids.push(newBooking(a, ov, view, "2027-01-05").id); }),
      b.commit((ov, view) => { ids.push(newBooking(b, ov, view, "2027-01-06").id); }),
      a.commit((ov, view) => { ids.push(newBooking(a, ov, view, "2027-01-07").id); }),
    ]);
    expect(new Set(ids).size).toBe(3); // ids no colisionan
    const final = mk(st, fixedClock(T0), { writerId: "C" }).init();
    for (const id of ids) expect(final.dataset.bookings.some((x) => x.id === id), id).toBe(true);
    expect(checkIntegrity(final.dataset)).toEqual([]);
  });

  it("sin Web Locks: cada commit parte del estado más reciente (no pisa a la otra pestaña)", async () => {
    const st = new FakeStorage();
    const a = mk(st, fixedClock(T0), { locks: null, writerId: "A" }); a.init();
    const b = mk(st, fixedClock(T0), { locks: null, writerId: "B" }); b.init();
    let ia = "", ib = "";
    await a.commit((ov, view) => { ia = newBooking(a, ov, view, "2027-01-05").id; });
    await b.commit((ov, view) => { ib = newBooking(b, ov, view, "2027-01-06").id; }); // b no vio el evento storage
    const final = mk(st, fixedClock(T0), { writerId: "C" }).init();
    expect(final.dataset.bookings.some((x) => x.id === ia)).toBe(true);
    expect(final.dataset.bookings.some((x) => x.id === ib)).toBe(true);
    expect(ia).not.toBe(ib);
  });

  it("el evento storage actualiza a la otra pestaña y avisa si detecta una escritura concurrente", async () => {
    const st = new FakeStorage(); const locks = fakeLocks();
    const a = mk(st, fixedClock(T0), { locks, writerId: "A" }); a.init();
    const b = mk(st, fixedClock(T0), { locks, writerId: "B" }); b.init();
    const listener = vi.fn(); b.subscribe(listener);
    await a.commit((ov, view) => { newBooking(a, ov, view); });
    b.handleStorageEvent({ key: DEMO_STORAGE_KEY, newValue: st.data.get(DEMO_STORAGE_KEY)! });
    expect(listener).toHaveBeenCalled();
    expect(b.getSnapshot().dataset.bookings.some((x) => x.id.startsWith("v-bk-"))).toBe(true);
    expect(b.getSnapshot().warnings).not.toContain("concurrent_write_detected");
    // Escritura "vieja" (rev ≤ al conocido) de otro writer: pérdida potencial ⇒ advertencia visible.
    const stale = JSON.parse(st.data.get(DEMO_STORAGE_KEY)!); stale.writerId = "Z"; stale.rev = 1;
    b.handleStorageEvent({ key: DEMO_STORAGE_KEY, newValue: JSON.stringify(stale) });
    expect(b.getSnapshot().warnings).toContain("concurrent_write_detected");
  });

  it("si otra pestaña reinicia, esta adopta el nuevo estado", async () => {
    const st = new FakeStorage(); const locks = fakeLocks();
    const a = mk(st, fixedClock(T0), { locks, writerId: "A" }); a.init();
    const bClock = fixedClock("2026-12-15T15:00:00Z");
    const b = mk(st, bClock, { locks, writerId: "B" }); b.init();
    await b.reset();
    a.handleStorageEvent({ key: DEMO_STORAGE_KEY, newValue: st.data.get(DEMO_STORAGE_KEY)! });
    expect(a.getSnapshot().persisted.baseDate).toBe("2026-12-15");
  });

  it("si otro código llama localStorage.clear() (key=null), la pestaña vuelve a persistir su estado", async () => {
    const st = new FakeStorage(); const s = mk(st); s.init();
    await s.commit((ov, view) => { newBooking(s, ov, view); });
    st.data.clear();
    s.handleStorageEvent({ key: null, newValue: null });
    expect(st.data.get(DEMO_STORAGE_KEY)).toBeTruthy();
  });
});
