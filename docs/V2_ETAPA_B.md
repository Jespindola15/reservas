# TURNUP V2 · Etapa B: correcciones críticas

Rama `v2-etapa-b`, sobre `main` 9d60d32. Sin despliegue y sin migraciones en producción.

## 1. Finanzas: totales sin límite de filas

**Antes:** `getFinance` traía como máximo 500 pagos (`take: 500`) y sumaba en memoria. Con más movimientos en
el período, todos los totales quedaban subestimados. En la base de prueba de noviembre (546 pagos) mostraba
$ 22.498.600 en lugar de $ 24.661.100.

**Ahora** (`src/modules/dashboard/finance.ts`):

- Los totales salen de una sola agregación en PostgreSQL (`SUM`/`COUNT` agrupados por moneda, tipo y medio)
  sobre **todos** los pagos del período, dentro de la misma transacción con seguridad por filas del complejo.
- El listado de movimientos se pagina (50 por página, orden estable por fecha e id) y no afecta los totales.
- Período: fechas inválidas vuelven al mes actual; si «desde» es posterior a «hasta», se invierten.
- Monedas: los totales usan la moneda del complejo. Si hubiera pagos de reservas en otra moneda, se informan
  aparte y **no** se suman.
- Anulaciones: un pago anulado se borra con auditoría, así que nunca suma.

Verificado sobre la base de prueba: 546 movimientos, $ 24.661.100, igual a la suma directa en SQL.

## 2. Pagos: duplicados, concurrencia y sobrepagos

**Antes:** `recordPayment` no tenía clave de idempotencia ni tope. Un reintento o una segunda pestaña podían
registrar el mismo cobro dos veces, y se aceptaba cobrar más que el precio.

**Ahora** (`src/modules/booking/payments.ts`, migración `20261210000000_payment_idempotency`):

- **Clave persistente:** cada formulario de pago lleva una clave única. La migración agrega
  `booking_payments.idempotency_key` con un índice único por complejo.
  - Repetir la misma operación devuelve el pago ya registrado («Ese pago ya estaba registrado: no se duplicó»).
  - La misma clave con otros datos se rechaza (`IDEMPOTENCY_MISMATCH`).
- **Bloqueo de fila:** se toma `SELECT … FOR UPDATE` sobre la reserva durante el registro y la anulación. Dos
  cobros simultáneos se procesan uno después del otro, y el segundo ve el saldo actualizado.
- **Tope por saldo:** una seña o pago no puede superar el saldo calculado por el servidor
  (`PAYMENT_EXCEEDS_BALANCE`).
  - Una devolución no puede superar lo abonado.
  - Si la reserva no tiene precio («a confirmar»), no hay tope.
- **Sin cambios en el resto:** se conservan los pagos parciales, la auditoría (ahora con el saldo previo), los
  permisos (registrar: dueño, administrador y personal; anular: dueño y administrador) y la pertenencia al
  complejo.
- **Historial compatible:** los pagos históricos quedan con clave `NULL` y siguen siendo válidos.
- El importe sugerido en el formulario ya no se redondea hacia arriba (antes `toFixed(0)` podía sugerir un
  peso de más).

### Inasistencias («No se presentó»)

TURNUP no tiene una política de cargo por inasistencia. Por eso, sin inventar cargos:

- El detalle de la reserva muestra lo cobrado y el resto «sin cobrar», aclarando que no se considera deuda
  (`Balance.enforceable = false`).
- **Estadísticas:**
  - «Proyectado» y «Pendiente de cobro» ya no incluyen inasistencias.
  - Lo efectivamente cobrado sí se suma en «Cobrado».
  - El saldo de las inasistencias se informa aparte (`noShowUnpaid`).
- El complejo puede seguir registrando un cobro de una inasistencia si lo hizo; el tope sigue siendo el precio.

Decisión de producto pendiente: definir si cada complejo puede configurar un cargo por inasistencia
(porcentaje del turno o total). Hasta entonces, nada se considera exigible.

## 3. WhatsApp: normalización internacional

**Antes:** a cualquier número que no empezara con 54 se le anteponía 54 (+1 415 … → 54 1 415 …). Un móvil
argentino escrito con 54 y sin 9 quedaba sin el 9.

**Ahora** (`src/lib/contact/whatsapp.ts`, `parsePhone`):

| Entrada | Resultado |
| --- | --- |
| `+` o `00` con otro código de país | Se respeta tal cual (E.164, 8 a 15 dígitos). `(0)` se ignora. |
| `+54` / `0054` / `54…` (12–13 dígitos) | Argentina: 549 + característica + número, agregando el 9 si falta. |
| Local argentino (`011 15 …`, `(0351) 15 …`, `336 …`) | Se quitan el 0 y el 15; tiene que quedar con 10 dígitos. |
| Extranjero sin `+` (`1 415 555 1234`) | Ambiguo: **no** se arma enlace. |
| Incompleto o inválido (`15 400-1234`, letras) | No se arma enlace. |
| Sin país configurado y número local | Ambiguo: no se arma enlace. |

El país sale del complejo (`countryForTenant`: zona horaria argentina o moneda ARS). Todas las pantallas que
arman enlaces lo pasan. Se conserva wa.me sin API ni envíos automáticos. El texto se codifica con
`encodeURIComponent`, que cubre acentos, ñ, emojis y saltos de línea.

## 4. Responsive

- **Detalle de reserva** (`reservas/[bookingId]/detail.module.css`):
  - Las columnas usan `minmax(0, …)`, así el contenido (emails largos, campos de texto) ya no las ensancha.
  - La lista de datos permite cortar palabras largas y pasa a una sola columna por debajo de 480 px.
- **Indicadores** (`ui.module.css`, `.statValue`): el tamaño de la cifra se adapta al ancho (mínimo 1,2 rem).
  Con eso «$ 24.661.100» entra en la tarjeta de Finanzas a 360 px.

Medición en 18 pantallas por 6 anchos (360, 390, 430, 768, 1024 y 1440 px): 0 combinaciones con scroll
horizontal; antes había 4. Las acciones «Registrar» y «Guardar» quedan visibles en todos los anchos (prueba E2E).

## Migración y rollback

`prisma/migrations/20261210000000_payment_idempotency/migration.sql`: aditiva y compatible con la versión
anterior. En una base descartable PostgreSQL 18 se verificó que aplica, que la reversión de `docs/ROLLBACK.md` §4
funciona y que se vuelve a aplicar sin diferencias con el esquema (`migrate diff` sin cambios).

## Pruebas agregadas

- `tests/integration/payments-finance-v2b.test.ts`:
  - 546 pagos con devolución, anulado, fuera de período y de otro complejo; paginación; fechas invertidas.
  - Monedas.
  - Reintentos y clave reutilizada con otros datos.
  - 5 envíos simultáneos con la misma clave; 3 cobros simultáneos distintos.
  - Sobrepago, devolución y saldo exacto; importes inválidos.
  - Aislamiento y claves por complejo; permisos; pagos históricos sin clave; inasistencia.
- `tests/unit/whatsapp.test.ts`: 36 casos nacionales, internacionales, inválidos, ambiguos y de codificación.
- `tests/unit/stats.test.ts`: inasistencias sin política.
- `tests/e2e/flows.spec.ts`: detalle de reserva y Finanzas sin scroll horizontal en 6 anchos, con acciones
  visibles.
