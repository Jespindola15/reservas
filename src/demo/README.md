# Modo demostración local de TURNUP (`/demo`)

Todo lo que hay bajo `src/demo/**` (y, desde la Entrega 2, `src/app/demo/**`) corre **solo en el navegador**:
datos ficticios, lógica local y almacenamiento en `localStorage`. No usa base de datos, Prisma, sesiones,
Better Auth, correo, almacenamiento externo, APIs reales ni Server Actions, y no agrega variables de entorno.

## Capas

| Capa | Ruta | Qué hace |
|---|---|---|
| Datos | `data/` | Generador **determinista** (PRNG con semilla) → dataset base de *Arena Norte — Complejo Deportivo*. |
| Estado | `store/` | `DemoStore`: dataset base + *overlay* de cambios del visitante, persistencia, reinicio, multi-pestaña. |
| Dominio | `domain/` | Selectores puros (estado operativo/financiero con las funciones de producción) e integridad. |
| UI | `src/app/demo/**` | (Entrega 2 en adelante) pantallas cliente bajo `/demo`. |

## Persistencia (clave `turnup-demo:v1`)

Se guarda `{ schemaVersion, seed, baseDate, rev, savedAt, writerId, overlay }`. El dataset base **no** se
guarda: se regenera de `(seed, baseDate, schemaVersion)`, por eso los ids son estables y el estado es chico.
Volver otro día **no** cambia `baseDate`; el reinicio sí (toma la fecha actual en hora de Argentina).

* Escrituras serializadas con **Web Locks** y siempre sobre el estado más reciente del almacenamiento;
  sin Web Locks se detecta la escritura concurrente y se avisa (`concurrent_write_detected`).
* Estado corrupto → se reinicia con aviso (y copia de respaldo acotada). Versión futura → no se sobrescribe.
* Cuota excedida / almacenamiento bloqueado → la demo sigue en memoria y avisa.
* El reinicio borra **solo** claves con prefijo `turnup-demo:`. Nunca `localStorage.clear()`.

## Aislamiento (se verifica automáticamente)

* ESLint (`eslint.config.mjs`): restricciones de imports y globales de red para `src/demo/**` y `src/app/demo/**`.
* `tests/demo/isolation.test.ts`: cierre **transitivo** de imports, módulos permitidos puros, sin `fetch`, cookies, `process.env`, etc.
* Módulos de `src/modules` permitidos: ver `DEMO_ALLOWED_MODULES` en `eslint.config.mjs`.

## Pruebas

```
npx vitest run -c vitest.demo.config.mts
```
(No usan base de datos ni `.env`.)
