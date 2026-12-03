# QA de cierre — escenarios, pruebas permanentes y reglas del informe económico

## H-1 (deadlock al vencer una retención con 2 pedidos simultáneos)
- Causa: `app_expire_pending_bookings` + inserción en `court_allocations` dentro de la misma transacción de dos pedidos concurrentes generaba `deadlock detected` (40P01 → P2034 en Prisma) y respondía 500.
- Solución: `withTransientRetry` (src/modules/booking/service.ts) reintenta la transacción completa (hasta 6 veces, espera breve con jitter) ante 40P01/40001/P2034. Las notificaciones (outbox) viven dentro de la transacción: no se duplican. Agotados los reintentos: 409 SLOT_UNAVAILABLE solo si el horario está probadamente ocupado; si no, 503 TEMPORARILY_BUSY recuperable y sin trazas.

## Escenario → prueba permanente
| Escenario | Prueba |
|---|---|
| S11 vencida + 2 pedidos (y 10) | tests/integration/h1-deadlock-retry.test.ts |
| Exclusión SQL, idempotencia, precio manipulado, pagos concurrentes, RLS, roles, enlaces privados | tests/integration/qa-cierre-seguridad.test.ts |
| Informe económico (seis turnos de $40.000) | tests/integration/economic-report-six-turns.test.ts |
| Ya cubiertos (no duplicados) | booking-engine, expiration, tenant-isolation, settle-activity-v2c, etc. |

## Informe económico — reglas de atribución
- Valor finalizado: turnos CONFIRMED cuyo fin ya pasó (derivado del reloj, sin cron ni usuario conectado); precio del turno, sin inventar pagos.
- Perspectiva A (actividad): por fecha del turno en la zona horaria del complejo; un turno que cruza medianoche pertenece al día en que empieza. La seña de un día anterior cuenta en el día del turno.
- Perspectiva B (finanzas): por fecha `paid_at`; dinero realmente recibido ese día. Las dos perspectivas nunca se suman.
- Excepciones: no-show y cancelación no generan deuda; reembolsos restan; anular un pago borra la fila (auditado). Importes en centavos.
- «Marcar como totalmente pagado»: monto calculado en el servidor (FOR UPDATE, expectedDue, clave de idempotencia); un doble clic registra un solo pago.

## Candado transaccional por cancha (segundo commit del candidato)
- Hallazgo: con 100 pedidos solapados en una misma cancha, la restricción EXCLUDE genera deadlocks y el reintento de H-1 los repetía (la prueba tardaba 3 s o 56–165 s; sin reintento, ~27 s).
- Cambio: `pg_advisory_xact_lock(hashtextextended(court_id, 0))` al inicio de la creación, tras validar el horario. Se libera solo al terminar la transacción. La restricción EXCLUDE y el reintento siguen activos; el candado solo ordena la cola.
- Alcance (tests/integration/court-lock-scope.test.ts): serializa solo la MISMA cancha; no frena otra cancha ni otro complejo; funciona entre sesiones independientes; no bloquea reprogramaciones ni cancelaciones; no queda retenido tras crear o rechazar. Las series recurrentes crean turno por turno, cada uno en su transacción.
- Resultado: la prueba de 100 pedidos pasa a 3 s estables y los deadlocks de PostgreSQL bajan a 0.

## send_notifications: aviso que desaparece durante el procesamiento (tercer commit)
- Problema previo: los avisos se reclaman (SENDING) en una transacción y se actualizan por id en otra; si el aviso desaparecía en el medio (p. ej. se eliminaba su complejo), el `update` lanzaba P2025 y el resto del lote quedaba en SENDING hasta el rescate automático.
- Cambio: los tres puntos (cierre, reintento y captura de error) usan `updateIfPresent` (`updateMany`): si no hay fila se registra la advertencia `notification.vanished` y el lote continúa. Cualquier otro error se propaga o se registra igual que antes.
- Pruebas: tests/integration/notifications-vanish.test.ts (5; 4 fallan sin el cambio, la de control pasa en ambos casos).
