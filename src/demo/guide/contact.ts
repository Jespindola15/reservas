/**
 * Destino comercial del botón «Quiero TURNUP para mi complejo».
 *
 * En el repositorio no hay un canal comercial oficial verificado (ni número de WhatsApp ni correo de TURNUP): no se inventa ninguno.
 * Mientras `COMMERCIAL_CONTACT_URL` sea `null`, el botón lleva a la página oficial existente para complejos (`/para-complejos`).
 * Para activar un canal verificado, reemplazar el valor por su URL (https://wa.me/… o mailto:…).
 */
export const COMMERCIAL_CONTACT_URL: string | null = null;
export const COMMERCIAL_FALLBACK_PATH = "/para-complejos";
export const commercialHref = (): string => COMMERCIAL_CONTACT_URL ?? COMMERCIAL_FALLBACK_PATH;
