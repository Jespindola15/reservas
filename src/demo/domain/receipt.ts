import type { DemoReceipt } from "../types";
import { DemoError } from "./errors";

/** Tope del comprobante guardado en el navegador (localStorage es chico: se reduce la imagen antes). */
export const DEMO_RECEIPT_MAX_CHARS = 220_000;
const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/;

/** Misma regla que el producto real (tipo y tamaño acotados), adaptada a lo que cabe en el navegador. */
export function validateReceipt(r: DemoReceipt | null | undefined): DemoReceipt | null {
  if (!r) return null;
  if (r.sample) return { sample: true, uploadedAt: r.uploadedAt };
  const m = DATA_URL.exec(r.dataUrl);
  if (!m || m[1] !== r.contentType || r.dataUrl.length > DEMO_RECEIPT_MAX_CHARS) throw new DemoError("RECEIPT_INVALID");
  return { contentType: r.contentType, dataUrl: r.dataUrl, fileName: r.fileName ? r.fileName.replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 80) || null : null, uploadedAt: r.uploadedAt };
}

/** Comprobante de EJEMPLO (ficticio): se dibuja con los datos de la reserva, sin ningún archivo. */
export const sampleReceipt = (at: string): DemoReceipt => ({ sample: true, uploadedAt: at });
