import type { Tx } from "@/lib/db/tenant-context";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { encodeWithinBudget } from "@/lib/storage/images";
import { sniffImageType } from "@/modules/courts/service";

/**
 * Comprobante OPCIONAL de una transferencia (imagen o PDF) que adjunta el jugador.
 *
 *  - Es un dato más para que el complejo verifique a mano: adjuntarlo NO acredita el pago ni
 *    confirma la reserva (la verificación sigue siendo manual y la hace quien tiene `payments.verify`).
 *  - El tipo se decide por la FIRMA de los bytes, nunca por el nombre ni el MIME del navegador.
 *  - Las imágenes se re-codifican a WebP (se quitan EXIF/GPS) y se acotan; los PDF se guardan tal cual
 *    con un tope menor. Un comprobante por reserva; los bytes quedan en la base, aislados por complejo.
 */

/** Tope de lo que se acepta recibir (una foto de celular antes de optimizar). */
export const RECEIPT_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const RECEIPT_MAX_PDF_BYTES = 1_500_000;
/** Debe coincidir con el CHECK de la tabla booking_receipts. */
export const RECEIPT_MAX_STORED_BYTES = 2 * 1024 * 1024;

export type ReceiptType = "image/webp" | "application/pdf";
export type PreparedReceipt = { contentType: ReceiptType; data: Buffer; fileName: string | null };

export function sniffReceiptType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return "application/pdf";
  return sniffImageType(bytes);
}

/** Nombre solo informativo: sin rutas ni caracteres raros, acotado. */
export function safeReceiptName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 80);
  return clean || null;
}

/** Valida y deja el archivo listo para guardar. Lanza RECEIPT_INVALID ante cualquier problema. */
export async function prepareReceipt(bytes: Uint8Array, rawName?: string | null): Promise<PreparedReceipt> {
  if (bytes.length === 0 || bytes.length > RECEIPT_MAX_UPLOAD_BYTES) throw new AppError("RECEIPT_INVALID");
  const type = sniffReceiptType(bytes);
  if (!type) throw new AppError("RECEIPT_INVALID");
  const fileName = safeReceiptName(rawName);
  if (type === "application/pdf") {
    if (bytes.length > RECEIPT_MAX_PDF_BYTES) throw new AppError("RECEIPT_INVALID");
    return { contentType: "application/pdf", data: Buffer.from(bytes), fileName };
  }
  try {
    // Un comprobante tiene texto chico: más resolución y calidad que una foto de cancha.
    const img = await encodeWithinBudget(bytes, (s, w) => s.resize({ width: w, height: w, fit: "inside", withoutEnlargement: true }), { maxWidth: 1800, startQuality: 82, target: 400 * 1024 });
    if (img.data.length > RECEIPT_MAX_STORED_BYTES) throw new AppError("RECEIPT_INVALID");
    return { contentType: "image/webp", data: img.data, fileName };
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("RECEIPT_INVALID");
  }
}

/** Lee el archivo de un campo de formulario (File) y lo prepara. Null si no se adjuntó nada. */
export async function receiptFromFormData(fd: FormData, field = "receipt"): Promise<PreparedReceipt | null> {
  const f = fd.get(field);
  if (!(f instanceof File) || f.size === 0) return null;
  return prepareReceipt(new Uint8Array(await f.arrayBuffer()), f.name);
}

/** Guarda (o reemplaza) el comprobante de una reserva. Dentro de la transacción del llamador. */
export async function saveReceiptInTx(tx: Tx, tenantId: string, bookingId: string, r: PreparedReceipt) {
  await tx.bookingReceipt.upsert({
    where: { tenantId_bookingId: { tenantId, bookingId } },
    create: { tenantId, bookingId, contentType: r.contentType, sizeBytes: r.data.length, data: new Uint8Array(r.data), fileName: r.fileName },
    update: { contentType: r.contentType, sizeBytes: r.data.length, data: new Uint8Array(r.data), fileName: r.fileName, uploadedAt: new Date() },
  });
}

/** Datos del comprobante SIN los bytes (para mostrar en pantalla). */
export async function receiptMeta(tx: Tx, tenantId: string, bookingId: string) {
  return tx.bookingReceipt.findFirst({ where: { tenantId, bookingId }, select: { id: true, contentType: true, sizeBytes: true, fileName: true, uploadedAt: true } });
}

/** Bytes del comprobante, para el endpoint privado del panel. */
export async function readReceipt(ctx: TenantContext, bookingId: string) {
  return withTenant(ctx, (tx) => tx.bookingReceipt.findFirst({ where: { tenantId: ctx.tenantId, bookingId }, select: { contentType: true, data: true, fileName: true, sizeBytes: true } }));
}
