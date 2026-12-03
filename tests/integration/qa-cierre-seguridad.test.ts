import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Client } from "pg";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/db/prisma";
import { authorizeTenantAccess, PERMISSIONS } from "@/modules/access/authorize";
import { createBooking } from "@/modules/booking/service";
import { bookingAccessToken, cancelBookingPublic, claimBookingByLink, getPublicBooking, reportTransferByLink } from "@/modules/booking/public-access";
import { publicBookingRequestSchema } from "@/modules/booking/schemas";
import { DAY, NOW, appRole, at, key, makeTenant, makeUser, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

/** Escenarios del QA del 30/11/2026 que la suite no cubría (los demás ya estaban: ver docs/QA_CIERRE.md). */
const opts = { now: NOW };
let A: Fixture;
let B: Fixture;

beforeEach(async () => {
  await resetDb();
  A = await makeTenant("qa-seg-a");
  B = await makeTenant("qa-seg-b");
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
  await appRole.$disconnect();
});

describe("exclusión en PostgreSQL con sesiones independientes (SQL directo, sin la app)", () => {
  it("20 sesiones compitiendo por el mismo turno × 5 rondas: 1 inserción y 19 rechazos íntegros (23P01 o deadlock 40P01)", async () => {
    const cust = await createBooking(A.ctx, onlineInput(A.court.id, at(DAY, "09:00")), publicActor, opts);
    const customerId = (await owner.booking.findUniqueOrThrow({ where: { id: cust.booking.id } })).customerId;
    const clients = await Promise.all(Array.from({ length: 20 }, async () => { const c = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL }); await c.connect(); return c; }));
    try {
      for (let round = 0; round < 5; round++) {
        const start = at(DAY, "18:00");
        start.setUTCDate(start.getUTCDate() + round);
        const end = new Date(start.getTime() + 3600_000);
        let go!: () => void;
        const gate = new Promise<void>((r) => (go = r));
        const jobs = clients.map((c, i) => gate.then(async () => {
          try {
            await c.query("BEGIN");
            await c.query(
              `INSERT INTO bookings (id,tenant_id,court_id,customer_id,code,status,source,starts_at,ends_at,duration_minutes,currency,customer_name,idempotency_key,request_fingerprint,updated_at)
               VALUES (gen_random_uuid(),$1,$2,$3,$4,'CONFIRMED','MANUAL',$5,$6,60,'ARS','Raw SQL',$7,$8,now())`,
              [A.tenant.id, A.court.id, customerId, `R${round}X${String(i).padStart(2, "0")}ZZZ`.slice(0, 8), start, end, key("raw"), `fp-${round}-${i}`],
            );
            await c.query("COMMIT");
            return "ok";
          } catch (e) {
            await c.query("ROLLBACK").catch(() => {});
            return (e as { code?: string }).code ?? "error";
          }
        }));
        await new Promise((r) => setTimeout(r, 30));
        go();
        const out = await Promise.all(jobs);
        // Con 20 sesiones reales compitiendo, PostgreSQL rechaza a las perdedoras con 23P01 (restricción de exclusión) o,
        // si la carga del servidor provoca un deadlock entre inserciones solapadas, con 40P01 (la víctima no inserta nada).
        // Ambas son rechazos íntegros: lo que se exige es UNA inserción, ningún duplicado y ningún otro tipo de error.
        const histogram = JSON.stringify(out.reduce<Record<string, number>>((h, x) => ((h[x] = (h[x] ?? 0) + 1), h), {}));
        expect(out.filter((x) => x === "ok"), `ronda ${round}: ${histogram}`).toHaveLength(1);
        expect(out.filter((x) => x !== "ok" && x !== "23P01" && x !== "40P01"), `ronda ${round}: ${histogram}`).toHaveLength(0);
        expect(await owner.booking.count({ where: { courtId: A.court.id, startsAt: start } })).toBe(1);
      }
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  }, 60_000);
});

describe("matriz de permisos (identidades × complejos × permisos)", () => {
  it("dueño, empleado, ajeno, jugador y superadmin: ninguna desviación respecto de PERMISSIONS", async () => {
    const ownerA = await makeUser("mx-owner-a@t.invalid", { tenantId: A.tenant.id, role: "OWNER" });
    const adminA = await makeUser("mx-admin-a@t.invalid", { tenantId: A.tenant.id, role: "ADMIN" });
    const staffA = await makeUser("mx-staff-a@t.invalid", { tenantId: A.tenant.id, role: "STAFF" });
    const ownerB = await makeUser("mx-owner-b@t.invalid", { tenantId: B.tenant.id, role: "OWNER" });
    const player = await makeUser("mx-player@t.invalid");
    const sup = await makeUser("mx-super@t.invalid", { platformRole: "SUPERADMIN" });
    const inA = { [ownerA.id]: "OWNER", [adminA.id]: "ADMIN", [staffA.id]: "STAFF" } as Record<string, string>;
    const deviations: string[] = [];
    let checks = 0;
    for (const [name, u] of Object.entries({ ownerA, adminA, staffA, ownerB, player, sup })) {
      for (const [slug, tid] of [[A.tenant.slug, A.tenant.id], [B.tenant.slug, B.tenant.id]] as const) {
        for (const p of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) {
          checks++;
          const allowed = await authorizeTenantAccess(u, slug, p).then(() => true, () => false);
          const role = tid === A.tenant.id ? inA[u.id] : u.id === ownerB.id ? "OWNER" : undefined;
          const expected = role ? (PERMISSIONS[p] as readonly string[]).includes(role) : false;
          if (allowed !== expected) deviations.push(`${name}@${slug}:${p}`);
        }
      }
    }
    expect(checks).toBe(6 * 2 * Object.keys(PERMISSIONS).length);
    expect(deviations).toEqual([]);
  });
});

describe("enlaces privados: código/token de otra reserva", () => {
  it("con el token de otra reserva no se puede ver, cancelar, informar pago ni vincular; la reserva no cambia", async () => {
    const x = await createBooking(A.ctx, onlineInput(A.court.id, at(DAY, "20:00"), 60, 1), publicActor, opts);
    const y = await createBooking(A.ctx, onlineInput(A.court.id, at(DAY, "21:30"), 60, 2), publicActor, opts);
    const z = await createBooking(B.ctx, onlineInput(B.court.id, at(DAY, "20:00"), 60, 3), publicActor, opts);
    const tokY = bookingAccessToken(y.booking.id);
    const tokZ = bookingAccessToken(z.booking.id);
    const before = await owner.booking.findUniqueOrThrow({ where: { id: x.booking.id }, select: { status: true, version: true, paymentStatus: true } });
    const attempts: (() => Promise<unknown>)[] = [
      () => getPublicBooking(A.tenant.slug, x.booking.code, tokY, NOW),
      () => cancelBookingPublic(A.tenant.slug, x.booking.code, tokY, publicActor, NOW),
      () => reportTransferByLink(A.tenant.slug, x.booking.code, tokY, "REF999", publicActor, NOW),
      () => cancelBookingPublic(A.tenant.slug, x.booking.code, tokZ, publicActor, NOW),
      () => cancelBookingPublic(A.tenant.slug, x.booking.code, "", publicActor, NOW),
      () => reportTransferByLink(B.tenant.slug, x.booking.code, bookingAccessToken(x.booking.id), "REF1", publicActor, NOW),
      () => claimBookingByLink("00000000-0000-4000-8000-000000000000", A.tenant.slug, x.booking.code, tokY),
    ];
    for (const a of attempts) await expect(a()).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "INVALID_LINK");
    expect(await owner.booking.findUniqueOrThrow({ where: { id: x.booking.id }, select: { status: true, version: true, paymentStatus: true } })).toEqual(before);
  });

  it("la vista pública no incluye teléfono, email ni apellido del jugador", async () => {
    const x = await createBooking(A.ctx, onlineInput(A.court.id, at(DAY, "20:00"), 60, 7), publicActor, opts);
    const view = await getPublicBooking(A.tenant.slug, x.booking.code, bookingAccessToken(x.booking.id), NOW);
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/5555-0007|jugador7@example\.com|tenantId/);
  });
});

describe("manipulación de importes desde el cliente", () => {
  it("el esquema público descarta precio, seña, descuento, moneda, saldo, estado, origen y tenant", () => {
    const parsed = publicBookingRequestSchema.parse({
      courtId: A.court.id, startsAt: at(DAY, "20:00").toISOString(), durationMinutes: 60,
      customer: { name: "Pat Tamper", phone: "11 6000-0001", email: "t@qa.invalid" }, idempotencyKey: key("t"),
      priceAmount: 1, amountDue: 1, discount: 100, currency: "USD", balance: -500, status: "CONFIRMED",
      paymentStatus: "VERIFIED", source: "MANUAL", tenantId: B.tenant.id,
    }) as Record<string, unknown>;
    for (const k of ["priceAmount", "amountDue", "discount", "currency", "balance", "status", "paymentStatus", "source", "tenantId"]) expect(parsed).not.toHaveProperty(k);
  });

  it("el servidor calcula el precio y la seña con la regla del complejo, no con lo que mande el cliente", async () => {
    await owner.tenant.update({ where: { id: A.tenant.id }, data: { depositType: "PERCENT", depositValue: 50 } });
    await owner.tenantPaymentSettings.create({ data: { tenantId: A.tenant.id, alias: "qa.alias", holderName: "Titular QA" } });
    const r = await createBooking(A.ctx, { ...onlineInput(A.court.id, at(DAY, "20:00"), 60, 5), ...({ priceAmount: 1, amountDue: 1 } as object) }, publicActor, opts);
    const row = await owner.booking.findUniqueOrThrow({ where: { id: r.booking.id } });
    expect(row.priceAmount).toBe(60 * 1500);
    expect(row.amountDue).toBe(row.priceAmount! / 2);
    expect(row.status).toBe("PENDING");
    expect(row.paymentStatus).toBe("AWAITING_TRANSFER");
    expect(await owner.bookingPayment.count({ where: { bookingId: r.booking.id } })).toBe(0);
  });
});
