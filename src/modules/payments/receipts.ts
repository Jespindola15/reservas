import type { Tx } from "@/lib/db/tenant-context";
import { withTenant, type TenantContext } from "@/lib/db/tenant-context";
import { AppError } from "@/lib/errors";
import { randomUUID } from "node:crypto";
import { getEnv } from "@/lib/env";
import { encodeWithinBudget, S3ObjectStore, type ObjectStore } from "@/lib/storage/images";
import { sniffImageType } from "@/modules/courts/service";

/**
 * Comprobante OPCIONAL de una transferencia (imagen o PDF) que adjunta el jugador.
 *
 *  - Es un dato más para que el complejo verifique a mano: adjuntarlo NO acredita el pago ni
 *    confirma la reserva (la verificación sigue siendo manual y la hace quien tiene `payments.verify`).
 *  - El tipo se decide por la FIRMA de los bytes, nunca por el nombre ni el MIME del navegador.
 *  - Las imágenes se re-codifican a WebP (se quitan EXIF/GPS) y se acotan; los PDF se guardan tal cual
 *    con un tope menor. Un comprobante por reserva, aislado por complejo.
 *  - Dónde quedan los bytes: por defecto en PostgreSQL (tabla con RLS). Si se configura RECEIPT_S3_BUCKET
 *    (bucket PRIVADO) van allí con clave `receipts/<complejo>/<uuid>` y la base guarda solo los metadatos;
 *    el archivo SIEMPRE se entrega a través de la app, con permiso `payments.read`, nunca por URL pública.
 *  - Retención: no se borra nada automáticamente. Reemplazar un comprobante deja el objeto anterior en el
 *    bucket (documentación financiera); la baja de un complejo es una decisión del titular, no un efecto lateral.
 */

let receiptStore: ObjectStore | null | undefined;
/** Store privado de comprobantes, o null si se guardan en PostgreSQL. */
export function getReceiptStore(): ObjectStore | null {
  if (receiptStore !== undefined) return receiptStore;
  const env = getEnv();
  receiptStore = env.IMAGE_STORAGE === "object" && env.RECEIPT_S3_BUCKET ? new S3ObjectStore(env.S3_ENDPOINT, env.RECEIPT_S3_BUCKET, env.S3_ACCESS_KEY_ID, env.S3_SECRET_ACCESS_KEY, env.S3_REGION) : null;
  return receiptStore;
}
/** Para pruebas. */
export function setReceiptStoreForTests(s: ObjectStore | null | undefined) {
  receiptStore = s;
}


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
  const store = getReceiptStore();
  let location: { data: Uint8Array<ArrayBuffer>; storageKey: null } | { data: null; storageKey: string };
  if (store) {
    const key = `receipts/${tenantId}/${randomUUID()}`;
    try {
      await store.put(key, new Uint8Array(r.data), r.contentType);
    } catch {
      // Nunca se cae a PostgreSQL en silencio: el jugador puede reintentar o informar sin comprobante.
      throw new AppError("RECEIPT_INVALID");
    }
    location = { data: null, storageKey: key };
  } else {
    location = { data: new Uint8Array(r.data), storageKey: null };
  }
  const common = { contentType: r.contentType, sizeBytes: r.data.length, fileName: r.fileName, ...location };
  await tx.bookingReceipt.upsert({
    where: { tenantId_bookingId: { tenantId, bookingId } },
    create: { tenantId, bookingId, ...common },
    update: { ...common, uploadedAt: new Date() },
  });
}

/** Datos del comprobante SIN los bytes (para mostrar en pantalla). */
export async function receiptMeta(tx: Tx, tenantId: string, bookingId: string) {
  return tx.bookingReceipt.findFirst({ where: { tenantId, bookingId }, select: { id: true, contentType: true, sizeBytes: true, fileName: true, uploadedAt: true } });
}

/** Bytes del comprobante, para el endpoint privado del panel. */
export async function readReceipt(ctx: TenantContext, bookingId: string): Promise<{ contentType: string; data: Uint8Array; fileName: string | null; sizeBytes: number } | null> {
  const row = await withTenant(ctx, (tx) => tx.bookingReceipt.findFirst({ where: { tenantId: ctx.tenantId, bookingId }, select: { contentType: true, data: true, storageKey: true, fileName: true, sizeBytes: true } }));
  if (!row) return null;
  if (row.data) return { contentType: row.contentType, data: row.data, fileName: row.fileName, sizeBytes: row.sizeBytes };
  const store = getReceiptStore();
  // La clave debe pertenecer al complejo que lee: defensa extra además del RLS de la fila.
  if (!store || !row.storageKey || !row.storageKey.startsWith(`receipts/${ctx.tenantId}/`)) return null;
  const obj = await store.get(row.storageKey);
  return obj ? { contentType: row.contentType, data: obj.data, fileName: row.fileName, sizeBytes: row.sizeBytes } : null;
}
