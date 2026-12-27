import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";


// -----------------------------------------------------------------------------
// Modo demostración local (/demo): aislamiento OBLIGATORIO del backend real.
// Complementa tests/demo/isolation.test.ts, que además verifica los imports TRANSITIVOS.
// Solo se permiten módulos puros (sin base de datos, sesiones, correo ni red).
// -----------------------------------------------------------------------------
const DEMO_ALLOWED_MODULES = [
  "booking/states", "booking/pricing", "booking/time", "booking/schemas", "booking/transfer-review",
  "exports/common", "exports/csv-table", "exports/safe", "exports/types", "exports/xlsx",
  "messaging/templates", "messaging/booking-messages", "messaging/availability-message", "messaging/event-labels",
  "notifications/labels", "notifications/templates",
  "payments/provider",
];
const DEMO_MSG = "El modo demo debe ser 100% local: no puede importar backend, base de datos, sesiones, correo ni red.";
const demoRestrictedImports = {
  paths: [
    { name: "server-only", message: DEMO_MSG },
    { name: "pg", message: DEMO_MSG },
    { name: "better-auth", message: DEMO_MSG },
    { name: "nodemailer", message: DEMO_MSG },
    { name: "next/headers", message: DEMO_MSG },
    { name: "next/server", message: DEMO_MSG },
    { name: "next/cache", message: DEMO_MSG },
  ],
  patterns: [
    // `regex` (y no `group` con negaciones): en gitignore no se puede re-incluir un archivo cuyo directorio está excluido.
    { regex: `^@/modules/(?!(?:${DEMO_ALLOWED_MODULES.join("|")})$)`, message: `${DEMO_MSG} Solo se permiten módulos puros (ver DEMO_ALLOWED_MODULES).` },
    { regex: "^\\.{1,2}/(?:.*/)?(?:modules|lib|generated)(?:/|$)", message: "Imports relativos hacia modules/lib/generated prohibidos: usá el alias @/modules/... permitido." },
    { group: ["@/lib/**", "**/lib/db*", "**/lib/env*", "**/lib/auth*"], message: DEMO_MSG },
    { group: ["@/generated/**", "**/generated/prisma*", "@prisma/*", "prisma", "better-auth/*", "@aws-sdk/*", "@getbrevo/*", "@sendinblue/*"], message: DEMO_MSG },
    { group: ["@/app/**", "!@/app/demo/**"], message: "La demo no puede importar rutas ni acciones del panel o la app reales." },
    { group: ["**/actions", "**/actions.ts", "**/actions.tsx"], message: "Prohibido importar Server Actions reales." },
    { group: ["node:*", "fs", "fs/*", "child_process", "crypto", "net", "http", "https", "dns", "dgram", "tls"], message: "Módulos de Node no disponibles ni permitidos en la demo." },
  ],
};
const demoEslint = {
  files: ["src/demo/**/*.{ts,tsx}", "src/app/demo/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": ["error", demoRestrictedImports],
    "no-restricted-globals": [
      "error",
      ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource"].map((name) => ({ name, message: "La demo no hace peticiones de red." })),
    ],
    "no-restricted-properties": [
      "error",
      { object: "window", property: "fetch", message: "La demo no hace peticiones de red." },
      { object: "navigator", property: "sendBeacon", message: "La demo no envía datos a ningún lado." },
      { object: "localStorage", property: "clear", message: "Prohibido localStorage.clear(): usar el reinicio que borra solo las claves de la demo." },
      { object: "window", property: "localStorage", message: "Usar el almacén de la demo (src/demo/store), que aísla las claves." },
    ],
    "no-restricted-syntax": [
      "error",
      { selector: "CallExpression[callee.property.name='clear'][callee.object.name=/torage/i]", message: "Prohibido storage.clear()." },
      { selector: "Literal[value='use server']", message: "Prohibido 'use server' en la demo (sin Server Actions)." },
    ],
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Parámetros posicionales de Server Actions que no se usan (prev state, formData).
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  demoEslint,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src/generated/**",
    "test-results/**",
    "playwright-report/**",
  ]),
]);

export default eslintConfig;
