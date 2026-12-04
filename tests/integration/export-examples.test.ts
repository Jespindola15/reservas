import { writeFileSync } from "node:fs";
import { DateTime } from "luxon";
import { afterAll, describe, it } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { runBookingsExport, runExport, EXPORT_KINDS } from "@/modules/exports/service";
import { TZ, appRole, key, owner, resetDb } from "../support/fixtures";

// Genera los archivos de ejemplo con datos 100 % ficticios (solo con EXAMPLES=1).
const run = process.env.EXAMPLES ? describe : describe.skip;
afterAll(async () => { await prisma.$disconnect(); await owner.$disconnect(); await appRole.$disconnect(); });
const loc = (d: string, h: string) => DateTime.fromISO(`${d}T${h}`, { zone: TZ }).toJSDate();

run("ejemplos", () => {
  it("genera XLSX y CSV", async () => {
    await resetDb();
    const t = await owner.tenant.create({ data: { slug: "club-ejemplo", name: "Club Ejemplo (ficticio)", timezone: TZ }, select: { id: true } });
    const c1 = await owner.court.create({ data: { tenantId: t.id, name: "Pádel 1", sport: "PADEL" } });
    const c2 = await owner.court.create({ data: { tenantId: t.id, name: "Fútbol 5 - Norte", sport: "FOOTBALL_5", isActive: false } });
    let n = 0;
    const mk = async (o: { court: string; d: string; h: string; name: string; phone: string | null; status?: "CONFIRMED" | "CANCELLED" | "NO_SHOW"; price?: number | null; series?: boolean }) => {
      n++;
      const cu = await owner.customer.create({ data: { tenantId: t.id, contactKey: `k${n}`, name: o.name, phone: o.phone } });
      const s = loc(o.d, o.h);
      return owner.booking.create({ data: { tenantId: t.id, courtId: o.court, customerId: cu.id, code: `EJ${String(n).padStart(5, "0")}`, status: o.status ?? "CONFIRMED", source: n % 2 ? "MANUAL" : "ONLINE", startsAt: s, endsAt: new Date(s.getTime() + 3600_000), durationMinutes: 60, priceAmount: o.price === undefined ? 4_000_000 : o.price, currency: "ARS", customerName: o.name, customerPhone: o.phone, idempotencyKey: key("ej"), ...(o.status === "CANCELLED" ? { cancelledAt: loc("2030-03-01", "09:00"), cancelReason: "Pronóstico de lluvia" } : {}) } });
    };
    const pay = (id: string, kind: "DEPOSIT" | "PAYMENT" | "REFUND", amount: number, method: "CASH" | "TRANSFER" = "CASH") => owner.bookingPayment.create({ data: { tenantId: t.id, bookingId: id, kind, method, amount, paidAt: loc("2030-03-02", "12:00"), idempotencyKey: key("pg") } });
    for (let i = 0; i < 6; i++) { const b = await mk({ court: c1.id, d: `2030-03-${String(5 + i).padStart(2, "0")}`, h: "19:00", name: `Jugador Ficticio ${i + 1}`, phone: `011 5555-010${i}` }); await pay(b.id, "DEPOSIT", 1_000_000); if (i === 0) await pay(b.id, "PAYMENT", 3_000_000); }
    const cx = await mk({ court: c2.id, d: "2030-03-12", h: "20:00", name: "Cancelación Ficticia", phone: "+54 11 5555-0200", status: "CANCELLED" });
    await pay(cx.id, "DEPOSIT", 1_000_000, "TRANSFER"); await pay(cx.id, "REFUND", 1_000_000, "TRANSFER");
    await mk({ court: c2.id, d: "2030-03-13", h: "21:00", name: '=HYPERLINK("http://ejemplo.invalido","Cliente")', phone: null, status: "NO_SHOW", price: null });
    // transferencias ficticias (verificada / rechazada / informada / esperando / vencida) con responsable
    const adm = await owner.user.create({ data: { email: "admin.ficticio@example.com", name: "Admin Ficticio" } });
    const tr = async (name: string, d: string, status: "PENDING" | "CONFIRMED" | "REJECTED" | "EXPIRED", ps: string, extra: Record<string, unknown> = {}) => {
      const b = await mk({ court: c1.id, d, h: "10:00", name, phone: "011 5555-0300" });
      await owner.booking.update({ where: { id: b.id }, data: { status, paymentStatus: ps, amountDue: 1_000_000, ...extra } });
      return b;
    };
    await tr("Transferencia verificada", "2030-03-15", "CONFIRMED", "VERIFIED", { transferReportedAt: loc("2030-03-10", "10:00"), paymentVerifiedAt: loc("2030-03-10", "12:00"), paymentVerifiedBy: adm.id, paymentReceivedAmount: 1_000_000 });
    const rj = await tr("Transferencia rechazada", "2030-03-16", "REJECTED", "TRANSFER_REPORTED", { transferReportedAt: loc("2030-03-10", "11:00"), cancelledAt: loc("2030-03-10", "15:00"), cancelReason: "No se acreditó el dinero" });
    await owner.auditLog.create({ data: { tenantId: t.id, actorType: "USER", actorUserId: adm.id, action: "booking.transfer.rejected", entityType: "booking", entityId: rj.id } });
    await tr("Transferencia informada", "2030-03-30", "PENDING", "TRANSFER_REPORTED", { transferReportedAt: loc("2030-03-19", "09:00"), expiresAt: loc("2030-03-25", "00:00") });
    await tr("Transferencia esperando", "2030-03-31", "PENDING", "AWAITING_TRANSFER", { expiresAt: loc("2030-03-25", "00:00") });
    await tr("Transferencia vencida", "2030-03-14", "EXPIRED", "AWAITING_TRANSFER", {});
    const tenant = { slug: "club-ejemplo", name: "Club Ejemplo (ficticio)", timezone: TZ, currency: "ARS" };
    const now = loc("2030-03-20", "12:00");
    const actor = { type: "USER" as const, userId: null };
    const x = await runBookingsExport({ tenantId: t.id, userId: null }, tenant, { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31", formato: "xlsx" }, actor, now);
    const c = await runBookingsExport({ tenantId: t.id, userId: null }, tenant, { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31", formato: "csv" }, actor, now);
    writeFileSync(`/tmp/evidence/ejemplo-${x.filename.replace("turnup-club-ejemplo-", "")}`, x.bytes);
    for (const k of EXPORT_KINDS) {
      if (k === "reservas") continue;
      const inp = k === "clientes" ? {} : { periodo: "rango", desde: "2030-03-01", hasta: "2030-03-31" };
      for (const formato of ["xlsx", "csv"]) {
        const r = await runExport(k, { tenantId: t.id, userId: null }, tenant, { ...inp, formato }, actor, now);
        writeFileSync(`/tmp/evidence/ejemplo-${r.filename.replace("turnup-club-ejemplo-", "")}`, r.bytes);
      }
    }
    writeFileSync(`/tmp/evidence/ejemplo-${c.filename.replace("turnup-club-ejemplo-", "")}`, c.bytes);
  }, 120_000);
});
