import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// La Content-Security-Policy de las páginas la genera src/proxy.ts (nonce por petición).
// Para respuestas que no pasan por el proxy (API, estáticos) se aplica esta base estricta.
const fallbackCsp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

const securityHeaders = [

  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=()" },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

// Solo en Deploy Previews de Netlify: la URL pública del PR se fija al compilar, para que el inicio de
// sesión use el mismo origen que el visitante sin editar variables del sitio. Nunca aplica a producción.
const previewUrl = process.env.CONTEXT === "deploy-preview" ? process.env.DEPLOY_PRIME_URL : undefined;

const nextConfig: NextConfig = {
  env: previewUrl ? { TURNUP_PREVIEW_URL: previewUrl } : {},
  // cacheComponents desactivado a propósito en la Fase 1: casi todo es dinámico
  // y por tenant/sesión; preferimos renderizado dinámico explícito antes que
  // arriesgar una caché compartida entre complejos. Ver docs/ARQUITECTURA.md.
  poweredByHeader: false,
  experimental: {
    // Subida de imágenes: el servidor acepta hasta 4 MB (logo/portada/galería) y 1,5 MB (canchas);
    // el navegador achica antes las fotos grandes. 4,5 MB en base64 ≈ 6 MB: el tope de un pedido a
    // una función de Netlify (AWS Lambda). No subir más sin pasar a subida directa al almacenamiento.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  serverExternalPackages: ["pg", "sharp"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: fallbackCsp }] },
      // El service worker nunca se cachea: así las actualizaciones llegan enseguida.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }] },
    ];
  },
};

export default nextConfig;
