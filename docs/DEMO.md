# Modo demostración (`/demo`) — documentación técnica y de mantenimiento

La demo comercial «Arena Norte — Complejo Deportivo» (slug ficticio `arena-norte`) es **100 % local**: no usa base de datos, Prisma, Neon, Supabase, Brevo, sesiones reales, Server Actions, APIs ni servicios externos, y no necesita variables de entorno nuevas. Administrador y jugador comparten un único estado local por navegador/perfil.

## 1. Arquitectura

| Capa | Ubicación | Responsabilidad |
|---|---|---|
| Generador determinista | `src/demo/data/generate.ts` (+ `names.ts`) | Dataset base (semilla `20260101`, fecha base = hoy en Argentina): canchas, clientes, reservas, pagos, transferencias, incidencias, historial. Siempre ficticio. |
| Almacén | `src/demo/store/` (`store.ts`, `persist.ts`, `overlay.ts`, `clock.ts`) | `DemoStore`: dataset base + *overlay* de cambios del visitante persistido en `localStorage` (clave `turnup-demo:v1`, esquema v3), Web Locks para escrituras, migraciones v1→v2→v3, recuperación ante estado corrupto/futuro, modo memoria si no hay `localStorage`. |
| Dominio | `src/demo/domain/` | Acciones puras `(overlay, vista, ctx, …)`: reservas, pagos, transferencias, canchas, horarios, bloqueos, series, comunicaciones; reportes de Finanzas (`reports.ts`), Estadísticas (`stats.ts`, `court-activity.ts`), períodos (`periods.ts`). Importes en centavos enteros. |
| Exportaciones | `src/demo/exports/` | 5 módulos × XLSX/CSV generados en el navegador reutilizando los escritores puros del producto (`exports/xlsx`, `csv-table`, `safe`). |
| UI | `src/app/demo/` | Rutas `/demo/**`, proveedor de estado (`_state/DemoProvider.tsx`), barra de demo (`_ui/DemoBar.tsx`), pantallas. `robots: noindex, nofollow` en el layout. |
| Fotos | `public/demo/photos/` + `CREDITS.md` | Imágenes con licencia y créditos. |

Flujo: `generate → DemoStore (base + overlay) → materialize → dominio/selectores → useDemo() en la UI`. Toda escritura pasa por `store.commit(mutator)`; si el mutador lanza `DemoError`, no se persiste nada.

## 2. Persistencia y reinicio
- Solo se leen/escriben claves `turnup-demo:*`. **Nunca `localStorage.clear()`** (prohibido por ESLint y verificado por test).
- Reinicio: borra únicamente las claves de la demo. El estado vive por navegador/perfil.
- Cambio de día/mes/año: la fecha base se conserva (`daysSinceBase`); «hoy» sale del reloj en zona Argentina; si pasan muchos días se avisa y se ofrece reiniciar.
- Migraciones: `MIGRATIONS` en `persist.ts` (cada una pura e idempotente). Al subir `DEMO_SCHEMA_VERSION` agregar la migración y un test en `tests/demo/persistencia-e5.test.ts`.

## 3. Aislamiento (reglas que NO se deben relajar)
1. ESLint `no-restricted-imports` + `no-restricted-globals` para `src/demo/**` y `src/app/demo/**` (`eslint.config.mjs`): solo módulos puros de `@/modules/*` de la lista `DEMO_ALLOWED_MODULES`; sin `fetch`, `XMLHttpRequest`, `WebSocket`, `'use server'`.
2. `tests/demo/isolation.test.ts`: cierre **transitivo** de imports de `src/demo`.
3. `scripts/demo/audit-bundles.mjs` (`npm run demo:audit:bundles` tras `next build`): ninguna ruta real contiene código demo y ninguna ruta demo contiene código de servidor/BD/correo/auth.
4. Pruebas E2E con `DATABASE_URL` inalcanzable (`playwright.demo.config.ts`) y suite de coexistencia contra el producto real (`playwright.demo-coexist.config.ts`, requiere PostgreSQL de pruebas).
5. Datos de cobro ficticios: CBU `0000…`, alias `arena.norte.demo`, titular «Arena Norte (DEMO)», aviso «PAGO SIMULADO — No realices ninguna transferencia bancaria.». Teléfonos `DEMO nnnn`, correos `@example.com`.

## 4. Selectores / mutaciones / exportaciones
- Lecturas: `src/demo/domain/selectors.ts`, `view-index.ts`. Mutaciones: `src/demo/domain/mutations.ts` (+ `transfers.ts`, `settings.ts`, `comms.ts`).
- Exportaciones: `BUILDERS` en `src/demo/exports/datasets.ts`; `generateDemoExport` en `service.ts`. Neutralización de fórmulas y XML inválido vía `exports/safe`. Límites en `exports/limits.ts` (sin truncado silencioso: error explícito).

## 5. Pruebas
| Comando | Qué cubre |
|---|---|
| `npm run test:demo` | Unitarias de la demo (14 archivos, 194 tests), sin DB ni env. |
| `npm run test:demo:e2e` | E2E escritorio+móvil (36) con DB inalcanzable; incluye `recorrido-e5.spec.ts` (24 pasos + instrumentación de red). |
| `npm run test:demo:parity` | Paridad real↔demo (finanzas, estadísticas, exportaciones) contra una BD **aislada** de pruebas (la demo nunca se conecta). |
| `npm run test:demo:coexist` | Coexistencia con sesión real, PWA, pestañas simultáneas; detecta SQL de la app. |
| `npm run demo:audit:bundles` | Auditoría de bundles. |

## 6. Qué es simulado / qué se excluye
Simulado: pagos y transferencias (no mueve dinero), WhatsApp/correo (solo redactor local), cuentas de jugador, sesión de administrador. Excluido: visitas al perfil público (no disponible en la demo), copia operativa y notas de datos personales del export real (reemplazadas por avisos de datos ficticios).

## 7. Guía para futuras actualizaciones de TURNUP
Cuando cambie en el producto real…
- **Reglas de reservas / estados / precios / zona horaria** (`booking/*`): re-ejecutar `test:demo` (usa los módulos puros directamente) y revisar `domain/availability.ts`, `rules.ts`.
- **Finanzas** (`getFinance`, `getActivity`, `listFinishedWithBalance`): actualizar `domain/reports.ts` y `domain/finance.ts`; correr `test:demo:parity` (finanzas) — es el detector de divergencias.
- **Estadísticas** (`dashboard/stats.ts`, actividad de canchas): actualizar `domain/stats.ts`, `court-activity.ts`; correr paridad de estadísticas.
- **Exportaciones** (`modules/exports/*`): actualizar `src/demo/exports/datasets.ts`; correr paridad de exportaciones (compara celda a celda 5 libros).
- **Nuevos campos/columnas**: agregarlos al tipo en `src/demo/types.ts`, al generador, a la migración si afecta lo persistido, y a las exportaciones.
- **Nuevos módulos de `@/modules`** que se quieran reutilizar: solo si son puros; agregarlos a `DEMO_ALLOWED_MODULES` en `eslint.config.mjs` **y** verificar `isolation.test.ts` + auditoría de bundles.
- Nunca importar `@/lib/*`, Prisma, Better Auth, `next/headers` ni Server Actions desde la demo. No agregar enlaces de la demo a producción sin autorización.
- Diferencias conocidas aceptadas (documentadas en los informes de paridad): `Estadísticas → cobrado` del producto real suma todas las monedas (la demo es mono-moneda); «Visitas al perfil público».
