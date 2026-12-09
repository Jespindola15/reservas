import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));

/**
 * Pruebas del modo demo: NO usan base de datos, .env ni servidor. Se ejecutan con
 *   npx vitest run -c vitest.demo.config.mts
 * (Archivo nuevo: no modifica la configuración de pruebas existente.)
 */
export default defineConfig({
  resolve: { alias: [{ find: /^@\//, replacement: `${src}/` }] },
  test: { include: ["tests/demo/**/*.test.ts"], environment: "node", testTimeout: 60_000 },
});
