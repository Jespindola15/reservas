"use client";

import { useState } from "react";
import ui from "@/components/ui.module.css";

/** Debajo del tope más chico del servidor (fotos de canchas: 1,5 MB). */
const TARGET_BYTES = 1_400_000;
const MAX_SIDE = 2400;
/** Por encima de esto ni se intenta enviar: Next.js y Netlify rechazarían el pedido sin un mensaje claro. */
const HARD_MAX_BYTES = 4 * 1024 * 1024;

/**
 * Campo de imagen que achica en el navegador las fotos grandes (típicas de celular, 2–6 MB) antes
 * de subirlas, para que entren en el límite de la función de Netlify (6 MB por pedido) y en los
 * topes del servidor. El servidor vuelve a validar tipo, tamaño y contenido, y genera el WebP final.
 * Si el navegador no puede procesarla, se envía el archivo original y decide el servidor.
 */
export function ImageFileInput({ name = "image", className, style, ariaLabel }: { name?: string; className?: string; style?: React.CSSProperties; ariaLabel?: string }) {
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setNote(null);
    if (!file || file.size <= TARGET_BYTES || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      if (file && file.size > HARD_MAX_BYTES) setNote({ kind: "error", text: "La imagen pesa más de 4 MB. Elegí otra o achicala antes de subirla." });
      return;
    }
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
      if (!blob || blob.size > HARD_MAX_BYTES) throw new Error("too_big");
      const dt = new DataTransfer();
      dt.items.add(new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
      input.files = dt.files;
      setNote({ kind: "info", text: `Imagen optimizada para subir (${(file.size / 1048576).toFixed(1)} MB → ${(blob.size / 1048576).toFixed(1)} MB).` });
    } catch {
      if (file.size > HARD_MAX_BYTES) setNote({ kind: "error", text: "La imagen pesa más de 4 MB. Elegí otra o achicala antes de subirla." });
    }
  };

  return (
    <>
      <input className={className ?? ui.input} style={style} type="file" name={name} accept="image/jpeg,image/png,image/webp" required aria-label={ariaLabel} onChange={onChange} />
      {note ? <span role={note.kind === "error" ? "alert" : "status"} className={note.kind === "error" ? `${ui.hint} ${ui.alertError}` : ui.hint}>{note.text}</span> : null}
    </>
  );
}
