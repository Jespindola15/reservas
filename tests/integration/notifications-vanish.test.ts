import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { logger } from "@/lib/logger";
import { createBooking } from "@/modules/booking/service";
import { processNotifications } from "@/modules/notifications/processor";
import type { EmailMessage, EmailProvider, SendResult } from "@/modules/notifications/providers";
import { DAY, NOW, at, makeTenant, onlineInput, owner, publicActor, resetDb, type Fixture } from "../support/fixtures";

// Un aviso reclamado puede desaparecer mientras se procesa el lote (p. ej. se elimina su complejo).
// El resto del lote debe continuar, sin duplicar correos ni tocar el estado de los demás, y sin ocultar otros errores.
const opts = { now: NOW };
let f: Fixture;

/** Proveedor de prueba: registra lo enviado y deja ejecutar una acción por mensaje (borrar filas, fallar, lanzar). */
class ScriptedProvider implements EmailProvider {
  readonly name = "scripted";
  readonly sent: EmailMessage[] = [];
  private calls = 0;
  constructor(private onSend: (m: EmailMessage, nth: number) => Promise<SendResult | void>) {}
  async send(m: EmailMessage): Promise<SendResult> {
    const nth = ++this.calls;
    const r = await this.onSend(m, nth);
    if (r) return r;
    this.sent.push(m);
    return { ok: true, providerMessageId: `s-${this.sent.length}` };
  }
}

async function ids() {
  return (await owner.notification.findMany({ orderBy: [{ priority: "asc" }, { createdAt: "asc" }], select: { id: true, status: true, kind: true } }));
}
const del = (id: string) => owner.notification.deleteMany({ where: { id } });

beforeEach(async () => {
  await resetDb();
  f = await makeTenant("vanish");
  await owner.tenant.update({ where: { id: f.tenant.id }, data: { contactEmail: "dueno@complejo.test", notifyOwner: true } });
  // Dos reservas => 4 avisos en cola (jugador y dueño de cada una).
  await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "20:00"), 90, 1), publicActor, opts);
  await createBooking(f.ctx, onlineInput(f.court.id, at(DAY, "22:00"), 60, 2), publicActor, opts);
  vi.restoreAllMocks();
});
afterAll(async () => {
  await prisma.$disconnect();
  await owner.$disconnect();
});

describe("aviso que desaparece durante el procesamiento", () => {
  it("desaparece el propio aviso mientras se envía (punto finish): se envía una sola vez y el lote sigue", async () => {
    const warn = vi.spyOn(logger, "warn");
    const all = await ids();
    expect(all).toHaveLength(4);
    const p = new ScriptedProvider(async (m, nth) => {
      if (nth === 2) await del(m.idempotencyKey!); // se elimina justo antes de confirmarse
    });
    const stats = await processNotifications({ provider: p, now: NOW });
    expect(stats.claimed).toBe(4);
    expect(stats.sent).toBe(4); // el proveedor lo aceptó: ese correo salió una vez
    expect(p.sent).toHaveLength(4);
    expect(new Set(p.sent.map((m) => m.idempotencyKey)).size).toBe(4); // sin duplicados
    const left = await ids();
    expect(left).toHaveLength(3);
    expect(left.every((r) => r.status === "SENT")).toBe(true);
    expect(warn.mock.calls.filter((c) => c[0] === "notification.vanished")).toHaveLength(1); // no se oculta
    // Una segunda pasada no reenvía nada.
    const again = await processNotifications({ provider: p, now: NOW });
    expect(again.claimed).toBe(0);
    expect(p.sent).toHaveLength(4);
  });

  it("desaparece OTRO aviso del lote: los demás se envían y quedan SENT; sin duplicados", async () => {
    const all = await ids();
    const victim = all[3]!.id;
    const p = new ScriptedProvider(async (_m, nth) => {
      if (nth === 1) await del(victim);
    });
    const stats = await processNotifications({ provider: p, now: NOW });
    expect(stats.claimed).toBe(4);
    expect(stats.failed).toBe(0);
    expect(p.sent).toHaveLength(4);
    const left = await ids();
    expect(left).toHaveLength(3);
    expect(left.every((r) => r.status === "SENT")).toBe(true);
  });

  it("falla temporal del proveedor y el aviso desapareció (punto de reintento): no explota y el resto se envía", async () => {
    const warn = vi.spyOn(logger, "warn");
    const victimOrder = 1;
    const p = new ScriptedProvider(async (m, nth) => {
      if (nth === victimOrder) {
        await del(m.idempotencyKey!);
        return { ok: false, retryable: true, error: "temporal" };
      }
    });
    const stats = await processNotifications({ provider: p, now: NOW });
    expect(stats.claimed).toBe(4);
    expect(stats.sent).toBe(3);
    expect(p.sent).toHaveLength(3);
    const left = await ids();
    expect(left).toHaveLength(3);
    expect(left.every((r) => r.status === "SENT")).toBe(true);
    expect(warn.mock.calls.filter((c) => c[0] === "notification.vanished")).toHaveLength(1);
  });

  it("excepción inesperada con el aviso desaparecido (punto del catch): se registra el error y el lote continúa", async () => {
    const error = vi.spyOn(logger, "error");
    const warn = vi.spyOn(logger, "warn");
    const p = new ScriptedProvider(async (m, nth) => {
      if (nth === 1) {
        await del(m.idempotencyKey!);
        throw new Error("boom del proveedor");
      }
    });
    const stats = await processNotifications({ provider: p, now: NOW });
    expect(stats.claimed).toBe(4);
    expect(stats.sent).toBe(3);
    expect(stats.retried).toBe(1);
    expect(error.mock.calls.filter((c) => c[0] === "notification.error")).toHaveLength(1); // el error original NO se oculta
    expect(warn.mock.calls.filter((c) => c[0] === "notification.vanished")).toHaveLength(1);
    expect(p.sent).toHaveLength(3);
  });

  it("control: una excepción SIN desaparición sigue registrándose y reprograma el aviso (comportamiento previo intacto)", async () => {
    const error = vi.spyOn(logger, "error");
    const warn = vi.spyOn(logger, "warn");
    let thrown = false;
    const p = new ScriptedProvider(async () => {
      if (!thrown) {
        thrown = true;
        throw new Error("fallo real");
      }
    });
    const stats = await processNotifications({ provider: p, now: NOW });
    expect(stats.sent).toBe(3);
    expect(stats.retried).toBe(1);
    expect(error.mock.calls.filter((c) => c[0] === "notification.error")).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => c[0] === "notification.vanished")).toHaveLength(0);
    const rows = await owner.notification.findMany({ select: { status: true, lastError: true, attempts: true } });
    expect(rows.filter((r) => r.status === "PENDING")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "SENT")).toHaveLength(3);
    expect(rows.find((r) => r.status === "PENDING")!.lastError).toContain("fallo real");
  });
});
