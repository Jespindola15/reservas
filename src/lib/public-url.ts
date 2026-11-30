import { getEnv } from "@/lib/env";

/** Origen público de la aplicación (sin barra final), el mismo que usan los correos. */
export function appBaseUrl(): string {
  return getEnv().BETTER_AUTH_URL.replace(/\/$/, "");
}

/** URL pública canónica de un complejo (para compartir, QR y emails). */
export function publicTenantUrl(slug: string): string {
  return `${appBaseUrl()}/${encodeURIComponent(slug)}`;
}
