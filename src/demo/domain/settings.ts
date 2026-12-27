import type { DemoDataset, DemoOverlay, DemoPaymentSettings, DemoReview, DemoTenant } from "../types";
import { putEntity } from "../store/overlay";
import { DemoError } from "./errors";
import type { Ctx } from "./mutations";

/** Dígito verificador de CBU/CVU (copia pura de `isValidCbu` de src/modules/payments/transfers.ts, que es de servidor). */
export function isValidCbu(v: string): boolean {
  if (!/^\d{22}$/.test(v)) return false;
  const d = v.split("").map(Number);
  const w1 = [7, 1, 3, 9, 7, 1, 3];
  const s1 = w1.reduce((a, w, i) => a + w * d[i]!, 0);
  if ((10 - (s1 % 10)) % 10 !== d[7]) return false;
  const w2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];
  const s2 = w2.reduce((a, w, i) => a + w * d[8 + i]!, 0);
  return (10 - (s2 % 10)) % 10 === d[21];
}

const bad = (message: string, field: string): never => { throw new DemoError("VALIDATION_ERROR", { field }, message); };
const blank = (v: string | undefined | null) => (v && v.trim() ? v.trim() : "");

export type PaymentSettingsInput = {
  depositType: string; depositValue: string; alias: string; cbuCvu: string; holderName: string; bankName: string;
  transferWindowMinutes: string | number; reviewWindowMinutes: string | number; instructions: string;
};

/** Misma validación que `paymentSettingsSchema` del producto real. Se aplica SOLO a reservas nuevas: las existentes conservan su copia (`transfer`). */
export function savePaymentSettings(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, i: PaymentSettingsInput): DemoPaymentSettings {
  void view;
  const alias = blank(i.alias), cbu = blank(i.cbuCvu).replace(/[\s-]/g, ""), holder = blank(i.holderName);
  if (alias && !/^[A-Za-z0-9.-]{6,20}$/.test(alias)) bad("El alias tiene entre 6 y 20 caracteres: letras, números, puntos o guiones.", "alias");
  if (cbu && !isValidCbu(cbu)) bad("El CBU/CVU debe tener 22 números y ser válido.", "cbuCvu");
  if (holder && holder.length < 3) bad("Ingresá el nombre del titular.", "holderName");
  const tw = Number(i.transferWindowMinutes), rw = Number(i.reviewWindowMinutes);
  if (!Number.isInteger(tw) || tw < 10 || tw > 1440) bad("El plazo para transferir va de 10 a 1440 minutos.", "transferWindowMinutes");
  if (!Number.isInteger(rw) || rw < 15 || rw > 2880) bad("El plazo para revisar va de 15 a 2880 minutos.", "reviewWindowMinutes");
  if (!["NONE", "FIXED", "PERCENT", "FULL"].includes(i.depositType)) bad("Elegí un tipo de pago anticipado.", "depositType");
  const type = i.depositType as DemoPaymentSettings["depositType"];
  const raw = blank(i.depositValue).replace(",", ".");
  const num = raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000) bad("El valor de la seña no es válido.", "depositValue");
  if (type !== "NONE" && !alias && !cbu) bad("Para pedir transferencias cargá un alias o un CBU/CVU.", "alias");
  if (type !== "NONE" && !holder) bad("Ingresá el titular de la cuenta.", "holderName");
  if (type === "PERCENT" && (!Number.isInteger(num) || num < 1 || num > 100)) bad("El porcentaje va de 1 a 100.", "depositValue");
  if (type === "FIXED" && num <= 0) bad("Ingresá el importe de la seña en pesos.", "depositValue");
  const depositValue = type === "FIXED" ? Math.round(num * 100) : type === "PERCENT" ? num : 0;
  const instructions = blank(i.instructions);
  if (instructions.length > 500) bad("Las instrucciones tienen hasta 500 caracteres.", "instructions");
  const next: DemoPaymentSettings = { alias, cbuCvu: cbu, holderName: holder, bankName: blank(i.bankName), transferWindowMinutes: tw, reviewWindowMinutes: rw, depositType: type, depositValue, instructions };
  ov.paymentSettings = { ...(ov.paymentSettings ?? {}), ...next };
  return next;
}

export type ProfileInput = Partial<Pick<DemoTenant, "name" | "contactPhone" | "contactEmail" | "address" | "city" | "description" | "cancellationPolicy" | "depositNote">> & { services?: string };
export function saveProfile(ov: DemoOverlay, _view: DemoDataset, _ctx: Ctx, i: ProfileInput): void {
  const patch: Partial<DemoTenant> = {};
  if (i.name !== undefined) { const n = blank(i.name); if (n.length < 2 || n.length > 100) bad("El nombre tiene entre 2 y 100 caracteres.", "name"); patch.name = n; }
  if (i.contactEmail !== undefined) { const e = blank(i.contactEmail); if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) bad("El email no es válido.", "contactEmail"); patch.contactEmail = e || null; }
  if (i.contactPhone !== undefined) { const t = blank(i.contactPhone); if (t.length > 30) bad("El teléfono es demasiado largo.", "contactPhone"); patch.contactPhone = t || null; }
  if (i.address !== undefined) patch.address = blank(i.address).slice(0, 200);
  if (i.city !== undefined) patch.city = blank(i.city).slice(0, 100);
  if (i.description !== undefined) { const d = blank(i.description); if (d.length > 600) bad("La descripción tiene hasta 600 caracteres.", "description"); patch.description = d; }
  if (i.cancellationPolicy !== undefined) patch.cancellationPolicy = blank(i.cancellationPolicy).slice(0, 500);
  if (i.depositNote !== undefined) patch.depositNote = blank(i.depositNote).slice(0, 500);
  if (i.services !== undefined) patch.services = i.services.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 12).map((x) => x.slice(0, 60));
  ov.tenant = { ...(ov.tenant ?? {}), ...patch };
}

export type RulesInput = { bookingRequiresApproval: boolean; pendingExpirationMinutes: number; minLeadMinutes: number; maxAdvanceDays: number; publicCancellationMinutes: number };
export function saveBookingRules(ov: DemoOverlay, _view: DemoDataset, _ctx: Ctx, r: RulesInput): void {
  const chk = (v: number, min: number, max: number, msg: string, f: string) => { if (!Number.isInteger(v) || v < min || v > max) bad(msg, f); };
  chk(r.pendingExpirationMinutes, 5, 1440, "El vencimiento de solicitudes va de 5 min a 24 h.", "pendingExpirationMinutes");
  chk(r.minLeadMinutes, 0, 10080, "La anticipación mínima va de 0 a 10080 minutos.", "minLeadMinutes");
  chk(r.maxAdvanceDays, 1, 365, "La anticipación máxima va de 1 a 365 días.", "maxAdvanceDays");
  chk(r.publicCancellationMinutes, 0, 10080, "El límite de cancelación va de 0 a 10080 minutos.", "publicCancellationMinutes");
  ov.tenant = { ...(ov.tenant ?? {}), ...r };
}

export function saveNotificationPrefs(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, p: NonNullable<DemoTenant["notificationPrefs"]>): void {
  void view;
  if (!Number.isInteger(p.digestHour) || p.digestHour < 0 || p.digestHour > 23) bad("La hora del resumen va de 0 a 23.", "digestHour");
  ov.tenant = { ...(ov.tenant ?? {}), notificationPrefs: p };
}

export function markOnboardingStep(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, step: number): void {
  const cur = new Set(view.tenant.onboardingDone ?? []);
  cur.add(step);
  ov.tenant = { ...(ov.tenant ?? {}), onboardingDone: [...cur].sort() };
}

export function markNoticesRead(ov: DemoOverlay, view: DemoDataset, _ctx: Ctx, ids: string[]): void {
  ov.tenant = { ...(ov.tenant ?? {}), readNotices: [...new Set([...(view.tenant.readNotices ?? []), ...ids])] };
}

export function replyReview(ov: DemoOverlay, view: DemoDataset, ctx: Ctx, id: string, reply: string): DemoReview {
  const cur = view.reviews.find((r) => r.id === id);
  if (!cur) throw new DemoError("NOT_FOUND");
  const text = blank(reply);
  if (text.length < 2 || text.length > 1000) bad("La respuesta tiene entre 2 y 1000 caracteres.", "reply");
  const next: DemoReview = { ...cur, reply: text, repliedAt: ctx.now.toISOString() };
  putEntity(ov, "reviews", next);
  return next;
}
