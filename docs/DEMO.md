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

## 8. Guía interactiva (recorrido comercial y ayuda por apartado)
Solo frontend, dentro de `/demo`. Sin red, Server Actions, variables de entorno ni dependencias nuevas.
- **Lógica pura** en `src/demo/guide/`: `types.ts`, `state.ts` (estado validado con Zod, transiciones puras), `tours.ts` (12 etapas del recorrido principal + 15 guías por apartado, todo hardcodeado), `slots.ts` (elige un turno libre que respeta la grilla real de la cancha), `contact.ts` (destino del botón comercial).
- **Interfaz** en `src/app/demo/_guide/`: `GuideProvider` (motor: navegación y avance), `GuideOverlay` (resaltado, tarjeta flotante en escritorio y hoja inferior en móvil, pantalla final), `GuideMenu` («Guía interactiva» y «?» en la barra), `WelcomePaths` (bienvenida).
- **Persistencia:** clave `turnup-demo:guide:v1` (estado, paso, etapas completadas, exploración libre, códigos de reservas usados). Al colgar del prefijo `turnup-demo:`, el **reinicio completo de la demo la borra**; «Reiniciar progreso de la guía» borra solo esta clave y no toca reservas ni cambios.
- **Robustez:** los pasos de acción (`done`) avanzan únicamente cuando el **estado real** de la demo muestra el resultado (reserva creada, transferencia informada, pago verificado, saldo cobrado, descarga). No se usan temporizadores ni fechas u horarios fijos. Los elementos se anclan con `data-tour="…"` (identificadores estables); un paso sin elemento visible muestra la tarjeta centrada. Un paso bloqueado (`blocked`) explica el motivo, ofrece una alternativa (`alternative`) y siempre puede omitirse.
- **Agregar una pantalla o un paso:** sumar el ancla `data-tour` al elemento, el paso en `tours.ts` y, si avanza por un resultado, su predicado `done` sobre `GuideCtx` (con test en `tests/demo/guide.test.ts`).
- **Contacto comercial:** `COMMERCIAL_CONTACT_URL` en `contact.ts` es `null` porque no hay un canal oficial verificado en el repositorio; mientras tanto el botón final lleva a `/para-complejos`. Para activar un canal, reemplazar el valor por su URL.
- Pruebas: `tests/demo/guide.test.ts` (unitarias) y `tests/demo-e2e/guia.spec.ts` (E2E, escritorio y móvil).

## 9. Pruebas E2E independientes del día y la hora

Las pruebas de `tests/demo-e2e` calculan sus fechas en la zona de la demo (`America/Argentina/Buenos_Aires`) con `tests/demo-e2e/clock.ts`
(no en UTC: pasadas las 21:00 de Argentina el día UTC ya es el siguiente). Para verificarlas en cualquier día y hora se puede fijar el instante:

```bash
DEMO_E2E_NOW=2026-12-18T06:00:00-03:00 npm run test:demo:e2e
```

Sin la variable se usa el reloj real. Los helpers esperan a que el calendario esté estable (el panel se dibuja en el cliente y su CSS se inyecta
en ese momento) antes de buscar horarios libres, y las pruebas que necesitan un segundo turno libre posterior lo piden explícitamente al elegir el horario.
La suite de coexistencia necesita PostgreSQL de pruebas con `log_statement=all` y `DEMO_PG_LOG` (por defecto `/tmp/pg-e5/log`).

## Verificar la transferencia desde la reserva (producto real y demo)

- **Una sola acción.** En el detalle de la reserva hay una sección «Pago por transferencia» con la seña requerida, el titular, el n.º de operación, el comprobante (si el jugador lo adjuntó) y el botón «Confirmar pago de $X y reserva» (verifica el pago **y** confirma el turno en una operación). «El importe es otro…» y «Rechazar» están en la misma sección. Quien no tiene el permiso `payments.verify` (personal) ve la información pero no las acciones.
- **Comprobante opcional.** El jugador puede adjuntar una imagen o un PDF al informar la transferencia (o después, mientras espera la verificación). Un comprobante **no acredita el pago**: la verificación sigue siendo manual. Producto real: se guarda en una tabla privada con aislamiento por complejo (límite 2 MB, imágenes convertidas a WebP sin metadatos, PDF ≤ 1,5 MB) y se sirve solo a quien tiene `payments.read`, con `Cache-Control: private, no-store`. Demo: es una imagen elegida por el visitante (reducida) o un «comprobante de ejemplo» ficticio, y vive únicamente en `localStorage`; nunca sale del navegador.
- **Navegación de ida y vuelta.** `Transferencias` sigue siendo el centro de trabajo (cola, filtros, exportación). Cada tarjeta tiene «Abrir reserva» y el detalle de la reserva enlaza a `Transferencias?reserva=<id>`.
- **Recorrido guiado.** Las etapas `tr-1` y `tr-2` ahora transcurren en el detalle de la reserva (`data-tour="booking-transfer"`).
- **Migración (producto real).** `prisma/migrations/20261217000000_booking_receipts` crea la tabla `booking_receipts`. Está en el repositorio pero **no se aplica en producción** hasta que se autorice.
