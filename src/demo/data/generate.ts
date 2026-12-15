import { resolvePrice } from "@/modules/booking/pricing";
import { sampleReceipt } from "../domain/receipt";
import { amountDueFor } from "../domain/rules";
import { generateSlots, localMidnight, todayIn } from "@/modules/booking/time";
import {
  DEMO_CURRENCY, DEMO_DEFAULT_SEED, DEMO_FUTURE_DAYS, DEMO_HISTORY_DAYS, DEMO_SCHEMA_VERSION, DEMO_TIMEZONE,
} from "../constants";
import type {
  DemoBlock, DemoBooking, DemoBookingStatus, DemoCourt, DemoException, DemoCustomer, DemoDataset, DemoMessage, DemoPayment,
  DemoPaymentKind, DemoPaymentMethod, DemoReview, DemoSeries, DemoSport,
} from "../types";
import { addDays, diffDays, instantAt, iso, plusMinutes } from "./dates";
import {
  CANCEL_REASONS, FIRST_NAMES, LAST_NAMES, REJECT_REASONS, REVIEW_COMMENTS, REVIEW_REPLIES, stripAccents,
} from "./names";
import { createRng, type Rng } from "./prng";

const TZ = DEMO_TIMEZONE;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DEPOSIT = { type: "PERCENT", value: 30 } as const;
const pesos = (n: number) => n * 100;

/** Clave de contacto idéntica a `customerContactKey` de producción (la prueba de paridad lo verifica). */
export function demoContactKey(email: string | null | undefined, phone: string | null | undefined): string {
  if (email && email.trim()) return email.trim().toLowerCase();
  return `tel:${(phone ?? "").replace(/\D/g, "")}`;
}

type CourtSpec = { id: string; name: string; sport: DemoSport; duration: number; step: number; price: number; capacity: number; surface: string; covered: boolean; archived?: boolean; description: string };

const COURT_SPECS: CourtSpec[] = [
  { id: "ct-padel-1", name: "Pádel 1", sport: "PADEL", duration: 90, step: 90, price: pesos(40_000), capacity: 4, surface: "Césped sintético", covered: true, description: "Cancha techada de cristal, ideal para jugar con cualquier clima." },
  { id: "ct-padel-2", name: "Pádel 2", sport: "PADEL", duration: 90, step: 90, price: pesos(40_000), capacity: 4, surface: "Césped sintético", covered: true, description: "Cancha techada de cristal con iluminación LED." },
  { id: "ct-padel-3", name: "Pádel 3", sport: "PADEL", duration: 90, step: 90, price: pesos(45_000), capacity: 4, surface: "Césped sintético premium", covered: true, description: "Cancha panorámica, la más pedida de las noches de fin de semana." },
  { id: "ct-padel-4", name: "Pádel 4", sport: "PADEL", duration: 90, step: 90, price: pesos(35_000), capacity: 4, surface: "Césped sintético", covered: false, description: "Cancha descubierta, la opción más económica." },
  { id: "ct-f5-norte", name: "Fútbol 5 Norte", sport: "FOOTBALL_5", duration: 60, step: 60, price: pesos(45_000), capacity: 10, surface: "Césped sintético", covered: false, description: "Cancha con iluminación nocturna y arcos reglamentarios." },
  { id: "ct-f5-sur", name: "Fútbol 5 Sur", sport: "FOOTBALL_5", duration: 60, step: 60, price: pesos(45_000), capacity: 10, surface: "Césped sintético", covered: false, description: "Cancha con iluminación nocturna, junto al buffet." },
  { id: "ct-f7-central", name: "Fútbol 7 Central", sport: "FOOTBALL_7", duration: 60, step: 60, price: pesos(65_000), capacity: 14, surface: "Césped sintético", covered: false, description: "La cancha grande del complejo, para partidos de 7 contra 7." },
  { id: "ct-padel-hist", name: "Pádel Histórica", sport: "PADEL", duration: 90, step: 90, price: pesos(30_000), capacity: 4, surface: "Cemento", covered: false, archived: true, description: "Cancha original del complejo, archivada tras la renovación. Se conserva su historial." },
];

function scheduleFor(sport: DemoSport) {
  const padel = sport === "PADEL";
  const weekdayClose = padel ? 1380 : 1440; // lun–jue
  const lateClose = 1560; // vie–sáb: cierra a las 02:00
  const sunOpen = 540;
  const sunClose = padel ? 1350 : 1380;
  return [1, 2, 3, 4].map((weekday) => ({ weekday, openMinute: 480, closeMinute: weekdayClose }))
    .concat([5, 6].map((weekday) => ({ weekday, openMinute: 480, closeMinute: lateClose })))
    .concat([{ weekday: 7, openMinute: sunOpen, closeMinute: sunClose }]);
}

function buildCourts(archivedAt: string): DemoCourt[] {
  return COURT_SPECS.map((s, i) => ({
    id: s.id, name: s.name, sport: s.sport, description: s.description,
    isActive: !s.archived, archivedAt: s.archived ? archivedAt : null,
    slotStepMinutes: s.step, allowedDurations: [s.duration], sortOrder: i, capacity: s.capacity,
    basePrice: s.sport === "PADEL" ? null : s.price,
    surface: s.surface, covered: s.covered, lighting: true,
    imageKey: s.sport === "PADEL" ? "padel" : s.sport === "FOOTBALL_5" ? "futbol5" : "futbol7",
    schedule: scheduleFor(s.sport),
    priceRules: [{ durationMinutes: s.duration, weekday: null, startMinute: null, endMinute: null, specialDate: null, amount: s.price }],
  }));
}

function buildCustomers(rng: Rng, count: number): DemoCustomer[] {
  const combos: string[][] = [];
  for (const f of FIRST_NAMES) for (const l of LAST_NAMES) combos.push([f, l]);
  for (let i = combos.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [combos[i], combos[j]] = [combos[j]!, combos[i]!];
  }
  const out: DemoCustomer[] = [];
  for (let i = 0; i < count; i++) {
    const [first, last] = combos[i]!;
    const n = String(i + 1).padStart(3, "0");
    const email = `${stripAccents(first!).toLowerCase()}.${stripAccents(last!).toLowerCase()}${n}@example.com`;
    const phone = `DEMO ${String(1000 + i * 37 % 9000).padStart(4, "0")}`;
    out.push({ id: `cu-${n}`, contactKey: demoContactKey(email, phone), name: `${first} ${last}`, phone, email, notes: null, createdAt: "" });
  }
  return out;
}

function code(rng: Rng, used: Set<string>): string {
  for (;;) {
    let s = "";
    for (let i = 0; i < 8; i++) s += ALPHABET[rng.int(0, ALPHABET.length - 1)];
    if (!used.has(s)) { used.add(s); return s; }
  }
}

type Draft = Omit<DemoBooking, "id"> & { pay: Omit<DemoPayment, "id" | "bookingId">[] };

function demandFor(weekday: number, minute: number, sport: DemoSport, daysFromBase: number): number {
  const h = (minute % 1440) / 60;
  const afterMidnight = minute >= 1440;
  let p = afterMidnight ? 0.12 : h < 12 ? 0.07 : h < 17 ? 0.14 : h < 20 ? 0.38 : h < 23 ? 0.5 : 0.3;
  if (weekday >= 6) p *= h < 17 ? 2.2 : 1.1;
  if (weekday === 7 && h >= 20) p *= 0.6;
  p *= sport === "PADEL" ? 1 : sport === "FOOTBALL_5" ? 1.15 : 0.85;
  if (daysFromBase > 0) p *= Math.max(0.2, 0.85 - daysFromBase / 70);
  return Math.min(0.92, p * 0.78);
}

export type GenerateOptions = { seed?: number; baseDate?: string };

/** Dataset base DETERMINISTA: misma (seed, baseDate, schemaVersion) ⇒ mismo resultado, ids y códigos. */
export function generateDataset(opts: GenerateOptions = {}): DemoDataset {
  const seed = opts.seed ?? DEMO_DEFAULT_SEED;
  const baseDate = opts.baseDate ?? todayIn(TZ);
  if (!localMidnight(baseDate, TZ)) throw new Error(`Fecha base inválida: ${baseDate}`);
  const root = createRng(seed);
  const historyStart = addDays(baseDate, -DEMO_HISTORY_DAYS, TZ);
  const futureEnd = addDays(baseDate, DEMO_FUTURE_DAYS, TZ);
  const baseNow = instantAt(baseDate, 12 * 60, TZ); // "ahora" lógico de la generación
  const archivedAfter = addDays(baseDate, -100, TZ);

  const courts = buildCourts(iso(instantAt(archivedAfter, 600, TZ)));
  const customers = buildCustomers(root.fork("customers"), 250);

  // Clientes con peso tipo Zipf: pocos muy frecuentes, muchos ocasionales.
  const cum: number[] = [];
  customers.reduce((acc, _c, i) => { const w = 1 / Math.pow(i + 1, 0.75); cum.push(acc + w); return acc + w; }, 0);
  const pickCustomer = (r: Rng): DemoCustomer => {
    const x = r.next() * cum[cum.length - 1]!;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid]! < x) lo = mid + 1; else hi = mid; }
    return customers[lo]!;
  };

  // Feriados / horarios especiales y bloqueos: el generador no crea reservas dentro de ellos (igual que el producto real).
  const exceptions: DemoException[] = [
    { id: "ex-001", courtId: null, date: addDays(baseDate, -30, TZ), kind: "CLOSED", openMinute: null, closeMinute: null, reason: "Feriado ficticio" },
    { id: "ex-002", courtId: null, date: addDays(baseDate, 12, TZ), kind: "CLOSED", openMinute: null, closeMinute: null, reason: "Feriado ficticio" },
    { id: "ex-003", courtId: null, date: addDays(baseDate, 19, TZ), kind: "SPECIAL_HOURS", openMinute: 10 * 60, closeMinute: 20 * 60, reason: "Horario reducido por evento ficticio" },
  ];
  const padel3 = courts.find((c) => c.name === "Pádel 3")!;
  const futbol7 = courts.find((c) => c.sport === "FOOTBALL_7")!;
  const blocks: DemoBlock[] = [
    { id: "bl-001", courtId: padel3.id, startsAt: iso(instantAt(addDays(baseDate, 5, TZ), 12 * 60, TZ)), endsAt: iso(instantAt(addDays(baseDate, 5, TZ), 16 * 60, TZ)), reason: "Mantenimiento de vidrios", createdAt: iso(instantAt(addDays(baseDate, -2, TZ), 10 * 60, TZ)) },
    { id: "bl-002", courtId: futbol7.id, startsAt: iso(instantAt(addDays(baseDate, 8, TZ), 9 * 60, TZ)), endsAt: iso(instantAt(addDays(baseDate, 8, TZ), 13 * 60, TZ)), reason: "Cambio de césped sintético", createdAt: iso(instantAt(addDays(baseDate, -1, TZ), 10 * 60, TZ)) },
  ];
  const blockRanges = blocks.map((b) => ({ courtId: b.courtId, s: Date.parse(b.startsAt), e: Date.parse(b.endsAt) }));

  // Los turnos de un día solo dependen de (fecha, horario, paso, duración, excepciones): se calculan una vez por tipo de cancha.
  const slotCache = new Map<string, ReturnType<typeof generateSlots>>();
  const slotsOf = (court: DemoCourt, date: string) => {
    const k = `${date}|${court.sport}|${court.slotStepMinutes}|${court.allowedDurations[0]}`;
    let v = slotCache.get(k);
    if (!v) { v = generateSlots({ operatingDate: date, tz: TZ, rules: court.schedule, stepMinutes: court.slotStepMinutes, durationMinutes: court.allowedDurations[0]!, exceptions: exceptions.filter((e) => e.courtId === null) }); slotCache.set(k, v); }
    const mine = blockRanges.filter((r) => r.courtId === court.id);
    return mine.length ? v.filter((sl) => !mine.some((r) => sl.startsAt.getTime() < r.e && sl.endsAt.getTime() > r.s)) : v;
  };

  const codes = new Set<string>();
  const taken = new Set<string>();
  const drafts: Draft[] = [];
  const settings = { transferWindowMinutes: 30, reviewWindowMinutes: 180 };
  const pendingExpiry = iso(instantAt(addDays(baseDate, 3, TZ), 12 * 60, TZ)); // plazos ampliados en la demo (ver informe)

  function priceOf(court: DemoCourt, date: string, weekday: number, minute: number, duration: number) {
    return resolvePrice(court.priceRules, { durationMinutes: duration, weekday, localMinute: minute, operatingDate: date, basePrice: court.basePrice });
  }

  function makeDraft(r: Rng, court: DemoCourt, slot: { startsAt: Date; endsAt: Date; localMinute: number; operatingDate: string; weekday: number }, customer: DemoCustomer, over: { seriesId?: string; source?: "ONLINE" | "MANUAL" } = {}): Draft {
    const future = slot.startsAt > baseNow;
    const finished = slot.endsAt <= baseNow;
    const source = over.source ?? (over.seriesId ? "MANUAL" : r.chance(0.58) ? "ONLINE" : "MANUAL");
    const duration = court.allowedDurations[0]!;
    const price = priceOf(court, slot.operatingDate, slot.weekday, slot.localMinute, duration);
    const leadH = source === "ONLINE" ? r.int(2, 96) : r.int(0, 72);
    let createdAt = plusMinutes(slot.startsAt, -leadH * 60 - r.int(0, 59));
    if (createdAt > baseNow) createdAt = plusMinutes(baseNow, -r.int(5, 600));
    const due = amountDueFor(price, DEPOSIT.type, DEPOSIT.value);

    let status: DemoBookingStatus;
    if (finished || (!future)) {
      status = over.seriesId && r.chance(0.94) ? "CONFIRMED" : r.weighted<DemoBookingStatus>([["CONFIRMED", 62], ["COMPLETED", 25], ["CANCELLED", 7], ["NO_SHOW", 3], ["REJECTED", source === "ONLINE" ? 1.5 : 0], ["EXPIRED", source === "ONLINE" ? 1.5 : 0]]);
    } else {
      status = over.seriesId ? "CONFIRMED" : r.weighted<DemoBookingStatus>([["CONFIRMED", 86], ["PENDING", source === "ONLINE" ? 8 : 0], ["CANCELLED", 6]]);
    }

    const b: Draft = {
      code: code(r, codes), courtId: court.id, customerId: customer.id, status, source,
      origin: source === "ONLINE" ? (r.chance(0.3) ? "MARKETPLACE" : "DIRECT") : null,
      startsAt: iso(slot.startsAt), endsAt: iso(slot.endsAt), operatingDate: slot.operatingDate, durationMinutes: duration,
      priceAmount: price, currency: DEMO_CURRENCY,
      customerName: customer.name, customerPhone: customer.phone, customerEmail: customer.email,
      notes: r.chance(0.04) ? "Llevamos pelota propia." : null,
      internalNotes: r.chance(0.03) ? "Cliente frecuente." : null,
      expiresAt: null, confirmedAt: null, cancelledAt: null, cancelReason: null, seriesId: over.seriesId ?? null,
      paymentStatus: source === "ONLINE" ? "NOT_REQUIRED" : null, amountDue: null,
      transferPayerName: null, transferReference: null, transferReportedAt: null, paymentVerifiedAt: null, paymentReceivedAmount: null,
      createdAt: iso(createdAt), updatedAt: iso(createdAt), version: 1, pay: [],
    };

    const online = source === "ONLINE" && due !== null && due > 0;
    const addPay = (kind: DemoPaymentKind, method: DemoPaymentMethod, amount: number, at: Date, note: string | null = null) => {
      if (amount > 0) b.pay.push({ kind, method, amount, note, paidAt: iso(at), recordedBy: method === "TRANSFER" ? null : "st-recepcion-1" });
    };
    const bank = ["Banco Ficticio", "Banco Demo", "Billetera Demo"];
    // Algunas transferencias traen un comprobante de ejemplo (ficticio). Se decide por el último dígito de la
    // referencia: no consume números del generador, así el resto de los datos de la demo no cambia.
    const withSampleReceipt = (at: string) => {
      if (b.transferReference && Number(b.transferReference.slice(-1)) % 2 === 0) b.receipt = sampleReceipt(at);
    };
    const confirmAt = plusMinutes(createdAt, r.int(5, 240));

    if (status === "PENDING") {
      const reported = r.chance(0.45);
      b.paymentStatus = reported ? "TRANSFER_REPORTED" : "AWAITING_TRANSFER";
      b.amountDue = due; b.expiresAt = pendingExpiry;
      if (reported) { b.transferReportedAt = iso(plusMinutes(baseNow, -r.int(10, 90))); b.transferReference = `DEMO-${r.int(100000, 999999)}`; b.transferPayerName = customer.name; withSampleReceipt(b.transferReportedAt); }
      b.createdAt = iso(plusMinutes(baseNow, -r.int(20, 200))); b.updatedAt = b.createdAt;
      return b;
    }
    if (status === "REJECTED") {
      b.paymentStatus = "TRANSFER_REPORTED"; b.amountDue = due; b.transferReportedAt = iso(plusMinutes(createdAt, 20)); b.transferReference = `DEMO-${r.int(100000, 999999)}`; b.transferPayerName = customer.name; withSampleReceipt(b.transferReportedAt);
      b.cancelledAt = iso(plusMinutes(createdAt, r.int(40, 300))); b.cancelReason = r.pick(REJECT_REASONS); b.updatedAt = b.cancelledAt;
      return b;
    }
    if (status === "EXPIRED") {
      b.paymentStatus = "AWAITING_TRANSFER"; b.amountDue = due; b.expiresAt = iso(plusMinutes(createdAt, settings.transferWindowMinutes)); b.updatedAt = b.expiresAt;
      return b;
    }

    // Confirmadas / realizadas / canceladas / no-show: seña y pagos.
    b.confirmedAt = iso(confirmAt);
    if (online) { b.paymentStatus = "VERIFIED"; b.amountDue = due; b.paymentVerifiedAt = iso(confirmAt); b.paymentReceivedAmount = due; b.transferReference = `DEMO-${r.int(100000, 999999)}`; b.transferReportedAt = iso(plusMinutes(confirmAt, -10)); withSampleReceipt(b.transferReportedAt); addPay("DEPOSIT", "TRANSFER", due!, confirmAt, `Seña por transferencia (${r.pick(bank)})`); }
    else if (price !== null && r.chance(0.3)) addPay("DEPOSIT", r.pick(["CASH", "TRANSFER"] as const), Math.round((price * 0.3) / 100) * 100, confirmAt);

    if (status === "CANCELLED") {
      const at = plusMinutes(createdAt, r.int(30, Math.max(60, Math.min(leadH * 60 - 30, 60 * 48))));
      b.cancelledAt = iso(at < baseNow ? at : plusMinutes(baseNow, -30)); b.cancelReason = r.pick(CANCEL_REASONS); b.updatedAt = b.cancelledAt;
      const dep = b.pay.reduce((s, p) => s + p.amount, 0);
      if (dep > 0 && r.chance(0.4)) addPay("REFUND", "TRANSFER", Math.round(dep / 2 / 100) * 100, plusMinutes(new Date(b.cancelledAt), 60), "Devolución parcial de seña");
      return b;
    }
    if (status === "NO_SHOW") { b.updatedAt = iso(slot.endsAt); return b; }

    // CONFIRMED / COMPLETED
    if (finished && price !== null) {
      const paid = b.pay.reduce((s, p) => s + p.amount, 0);
      const balance = Math.max(0, price - paid);
      const roll = r.next();
      const at = plusMinutes(slot.startsAt, r.int(0, duration + 30));
      const method = r.weighted<DemoPaymentMethod>([["CASH", 45], ["TRANSFER", 25], ["CARD", 20], ["MERCADOPAGO_MANUAL", 10]]);
      if (roll < 0.86) addPay("PAYMENT", method, balance, at, "Saldo del turno");
      else if (roll < 0.94) addPay("PAYMENT", method, Math.round(balance / 2 / 100) * 100, at, "Pago parcial");
      b.updatedAt = iso(at);
    } else if (future && price !== null && !online && r.chance(0.12)) {
      const already = b.pay.reduce((s, p) => s + p.amount, 0);
      addPay("PAYMENT", "TRANSFER", price - already, plusMinutes(baseNow, -r.int(60, 2000)), "Pagado por adelantado");
    }
    return b;
  }

  // 1) Reservas recurrentes (series semanales).
  const series: DemoSeries[] = [];
  const sRng = root.fork("series");
  const activeCourts = courts.filter((c) => c.isActive);
  for (let i = 0; i < 14; i++) {
    const court = activeCourts[i % activeCourts.length]!;
    const customer = customers[sRng.int(0, 40)]!;
    const weekday = sRng.pick([1, 2, 3, 4, 5, 6, 7] as const);
    const sample = generateSlots({ operatingDate: nextWeekday(addDays(baseDate, -7, TZ), weekday), tz: TZ, rules: court.schedule, stepMinutes: court.slotStepMinutes, durationMinutes: court.allowedDurations[0]! });
    const evening = sample.filter((s) => s.localMinute >= 1140 && s.localMinute < 1380);
    const slot = (evening.length ? evening : sample)[sRng.int(0, Math.max(0, (evening.length ? evening : sample).length - 1))]!;
    const startsOn = nextWeekday(addDays(baseDate, -sRng.int(40, 150), TZ), weekday);
    const endsOn = addDays(baseDate, sRng.int(30, 120), TZ);
    series.push({ id: `sr-${String(i + 1).padStart(3, "0")}`, courtId: court.id, customerId: customer.id, weekday, startMinute: slot.localMinute, durationMinutes: court.allowedDurations[0]!, startsOn, endsOn, status: "ACTIVE", notes: "Reserva fija semanal." });
  }
  for (const s of series) {
    const court = courts.find((c) => c.id === s.courtId)!;
    const customer = customers.find((c) => c.id === s.customerId)!;
    for (let d = s.startsOn; d <= s.endsOn; d = addDays(d, 7, TZ)) {
      if (d < historyStart || d > futureEnd) continue;
      const slot = slotsOf(court, d).find((x) => x.localMinute === s.startMinute);
      if (!slot) continue;
      const key = `${court.id}|${slot.startsAt.toISOString()}`;
      if (taken.has(key)) continue;
      taken.add(key);
      drafts.push(makeDraft(root.fork(`sb:${s.id}:${d}`), court, slot, customer, { seriesId: s.id }));
    }
  }

  // 2) Reservas sueltas, día por día y cancha por cancha.
  for (let d = historyStart; d <= futureEnd; d = addDays(d, 1, TZ)) {
    const daysFromBase = diffDays(baseDate, d, TZ);
    for (const court of courts) {
      if (court.archivedAt && d >= archivedAfter) continue; // la cancha histórica solo tiene pasado
      const slots = slotsOf(court, d);
      if (!slots.length) continue;
      const r = root.fork(`bk:${d}:${court.id}`);
      for (const slot of slots) {
        const key = `${court.id}|${slot.startsAt.toISOString()}`;
        if (taken.has(key)) continue;
        if (!r.chance(demandFor(slot.weekday, slot.localMinute, court.sport, Math.max(0, daysFromBase)))) continue;
        taken.add(key);
        drafts.push(makeDraft(r, court, slot, pickCustomer(r)));
      }
    }
  }

  // 3) Ids estables: orden por (inicio, cancha).
  drafts.sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : a.courtId < b.courtId ? -1 : 1));
  const bookings: DemoBooking[] = [];
  const payments: DemoPayment[] = [];
  let payN = 0;
  drafts.forEach((dr, i) => {
    const { pay, ...rest } = dr;
    const id = `bk-${String(i + 1).padStart(5, "0")}`;
    bookings.push({ id, ...rest });
    for (const p of pay) payments.push({ id: `pay-${String(++payN).padStart(6, "0")}`, bookingId: id, ...p });
  });

  // 4) Fecha de alta de clientes = su primera reserva (o antes, si no tienen).
  const first = new Map<string, string>();
  for (const b of bookings) if (!first.has(b.customerId) || b.createdAt < first.get(b.customerId)!) first.set(b.customerId, b.createdAt);
  const cRng = root.fork("customer-created");
  for (const c of customers) c.createdAt = first.get(c.id) ?? iso(plusMinutes(baseNow, -cRng.int(1, 150) * 1440));

  // 5) Reseñas y comunicaciones simuladas.
  const reviews: DemoReview[] = [];
  const rvRng = root.fork("reviews");
  for (const b of bookings) {
    if (!(b.status === "CONFIRMED" || b.status === "COMPLETED") || new Date(b.endsAt) > baseNow) continue;
    if (diffDays(b.operatingDate, baseDate, TZ) > 150 || !rvRng.chance(0.075)) continue;
    const rating = rvRng.weighted([[5, 55], [4, 30], [3, 10], [2, 3], [1, 2]] as const);
    const createdAt = iso(plusMinutes(new Date(b.endsAt), rvRng.int(60, 2880)));
    const replied = rvRng.chance(0.4);
    reviews.push({ id: `rv-${String(reviews.length + 1).padStart(4, "0")}`, bookingId: b.id, courtId: b.courtId, customerId: b.customerId, rating, comment: rvRng.pick(REVIEW_COMMENTS[rating]!), createdAt, reply: replied ? rvRng.pick(REVIEW_REPLIES) : null, repliedAt: replied ? iso(plusMinutes(new Date(createdAt), 300)) : null });
  }

  const messages: DemoMessage[] = [];
  const mRng = root.fork("messages");
  const msg = (b: DemoBooking, event: DemoMessage["event"], body: string, at: string) =>
    messages.push({ id: `ms-${String(messages.length + 1).padStart(5, "0")}`, bookingId: b.id, customerId: b.customerId, channel: mRng.chance(0.7) ? "WHATSAPP" : "EMAIL", event, body, createdAt: at, status: "SIMULATED" });
  for (const b of bookings) {
    const dd = diffDays(b.operatingDate, baseDate, TZ);
    if (dd > 14 || dd < -7) continue;
    const court = courts.find((c) => c.id === b.courtId)!.name;
    if (b.status === "CONFIRMED" || b.status === "COMPLETED") {
      msg(b, "BOOKING_CONFIRMED", `Hola ${b.customerName.split(" ")[0]}, tu turno en ${court} (${b.operatingDate}) quedó confirmado. Código ${b.code}.`, b.confirmedAt ?? b.createdAt);
      if (dd <= 0 && dd >= -2 && new Date(b.endsAt) > baseNow) msg(b, "BOOKING_REMINDER", `Te recordamos tu turno de hoy en ${court}.`, iso(plusMinutes(new Date(b.startsAt), -180)));
      if (dd > 0 && dd <= 2) msg(b, "BOOKING_REMINDER", `Te recordamos tu turno en ${court} (${b.operatingDate}).`, iso(plusMinutes(baseNow, -60)));
    } else if (b.status === "PENDING") msg(b, "TRANSFER_PENDING", `Tu reserva en ${court} espera la transferencia de la seña.`, b.createdAt);
    else if (b.status === "CANCELLED" || b.status === "REJECTED") msg(b, "BOOKING_CANCELLED", `Tu reserva ${b.code} fue cancelada.`, b.cancelledAt ?? b.updatedAt);
  }

  return {
    meta: { schemaVersion: DEMO_SCHEMA_VERSION, seed, baseDate, historyStart, futureEnd },
    tenant: {
      name: "Arena Norte — Complejo Deportivo", slug: "arena-norte", timezone: TZ, currency: DEMO_CURRENCY,
      address: "Av. Ejemplo 1234", city: "Ciudad Demo",
      description: "Complejo ficticio con cuatro canchas de pádel, dos de fútbol 5 y una de fútbol 7, pensado para que conozcas TURNUP.",
      contactPhone: null, contactEmail: null, pendingExpirationMinutes: 60,
      minLeadMinutes: 60, maxAdvanceDays: 30, bookingRequiresApproval: false, publicCancellationMinutes: 720,
      cancellationPolicy: "Podés cancelar sin cargo hasta 12 horas antes del turno. Pasado ese plazo, la seña no se devuelve (datos ficticios de demostración).",
      depositNote: "Pago simulado: en la demostración no se transfiere dinero real.",
      services: ["Vestuarios con duchas", "Buffet y parrilla", "Estacionamiento", "Alquiler de paletas y pelotas", "Wi-Fi", "Kiosco"],
    },
    paymentSettings: {
      alias: "arena.norte.demo", cbuCvu: "0000000000000000000000", holderName: "Arena Norte (DEMO)", bankName: "Banco Ficticio",
      transferWindowMinutes: settings.transferWindowMinutes, reviewWindowMinutes: settings.reviewWindowMinutes, depositType: DEPOSIT.type, depositValue: DEPOSIT.value,
      instructions: "Datos ficticios: no realices ninguna transferencia bancaria.",
    },
    courts, customers, bookings, payments, series,
    staff: [
      { id: "st-duenio", name: "Valeria Demo", email: "valeria@example.com", role: "OWNER" },
      { id: "st-admin-1", name: "Marcos Demo", email: "marcos@example.com", role: "ADMIN" },
      { id: "st-recepcion-1", name: "Lucía Demo", email: "lucia@example.com", role: "STAFF" },
      { id: "st-recepcion-2", name: "Dante Demo", email: "dante@example.com", role: "STAFF" },
    ],
    reviews, messages, exceptions, blocks, incidents: [], messageEvents: [], templates: [],
  };
}

function nextWeekday(date: string, weekday: number): string {
  const wd = localMidnight(date, TZ)!.weekday;
  return addDays(date, (weekday - wd + 7) % 7, TZ);
}
