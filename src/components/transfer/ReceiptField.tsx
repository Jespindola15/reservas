"use client";

import { useState } from "react";
import ui from "@/components/ui.module.css";

const TARGET_BYTES = 1_400_000;
const MAX_SIDE = 2400;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PDF_BYTES = 1_500_000;

/**
 * Campo OPCIONAL para adjuntar el comprobante de la transferencia (foto/captura o PDF).
 * Las fotos grandes se achican en el navegador (límite de la función de Netlify); el servidor vuelve
 * a validar tipo por contenido y tamaño. Adjuntar un comprobante no acredita el pago.
 */
export function ReceiptField({ name = "receipt", label = "Comprobante (opcional)" }: { name?: string; label?: string }) {
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setNote(null);
    if (!file) return;
    if (file.type === "application/pdf") {
      if (file.size > MAX_PDF_BYTES) {
        input.value = "";
        setNote({ kind: "error", text: "El PDF pesa más de 1,5 MB. Adjuntá una captura o foto del comprobante." });
      }
      return;
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      input.value = "";
      setNote({ kind: "error", text: "Adjuntá una imagen (JPG, PNG o WebP) o un PDF." });
      return;
    }
    if (file.size <= TARGET_BYTES) return;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close();
      let blob: Blob | null = null;
      for (const q of [0.88, 0.8, 0.7, 0.6]) {
        blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
        if (blob && blob.size <= TARGET_BYTES) break;
      }
      if (!blob || blob.size > MAX_IMAGE_BYTES) throw new Error("too_big");
      const dt = new DataTransfer();
      dt.items.add(new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
      input.files = dt.files;
    } catch {
      if (file.size > MAX_IMAGE_BYTES) {
        input.value = "";
        setNote({ kind: "error", text: "La imagen pesa más de 4 MB. Elegí otra o sacale una captura." });
      }
    }
  };

  return (
    <label className={ui.field}>
      <span className={ui.label}>{label}</span>
      <input className={ui.input} type="file" name={name} accept="image/jpeg,image/png,image/webp,application/pdf" onChange={onChange} />
      <span className={ui.hint}>Foto, captura o PDF del comprobante. Es opcional: ayuda al complejo a encontrar tu pago, pero el turno se confirma cuando lo verifique.</span>
      {note ? <span role={note.kind === "error" ? "alert" : "status"} className={note.kind === "error" ? `${ui.hint} ${ui.alertError}` : ui.hint}>{note.text}</span> : null}
    </label>
  );
}
