import { DEMO_RECEIPT_MAX_CHARS } from "@/demo/domain/receipt";
import type { DemoReceipt } from "@/demo/types";

/**
 * Lee un comprobante elegido por la persona y lo reduce para que entre en el navegador (la demo no sube
 * nada a ningún servidor). Solo imágenes: el producto real también acepta PDF.
 */
export async function fileToDemoReceipt(file: File, nowIso: string): Promise<DemoReceipt> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("En la demo podés adjuntar una imagen JPG, PNG o WebP (el producto real también acepta PDF).");
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  for (const q of [0.7, 0.55, 0.4, 0.3]) {
    const dataUrl = canvas.toDataURL("image/jpeg", q);
    if (dataUrl.length <= DEMO_RECEIPT_MAX_CHARS) return { contentType: "image/jpeg", dataUrl, fileName: file.name.replace(/\.\w+$/, "") + ".jpg", uploadedAt: nowIso };
  }
  throw new Error("La imagen es demasiado pesada para la demo. Elegí otra más liviana.");
}
