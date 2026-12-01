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
