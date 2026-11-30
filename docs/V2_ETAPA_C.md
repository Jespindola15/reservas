# TURNUP V2 · Etapa C: experiencia operativa y finanzas del día

Rama `v2-etapa-c`, sobre `v2-etapa-b` (59a3981). Sin despliegue, sin push y **sin migraciones**: todo lo
nuevo se calcula a partir de tablas que ya existían (`bookings`, `booking_payments`, `courts`).

## 1. Estructura del panel

Navegación principal (escritorio): **Inicio · Calendario · Reservas · Transferencias · Clientes · Finanzas ·
Estadísticas · Configuración**. Grupo secundario: Avisos y «Ver mi página pública».

- Finanzas y Estadísticas solo aparecen con el permiso `stats.read`; Configuración con `tenant.settings`
  (el servidor vuelve a exigir el permiso en cada página y acción).
- **Configuración** es una página nueva que agrupa lo que antes estaba suelto en el menú: Canchas y precios,
  Feriados y bloqueos, Página y fotos, Opiniones, Datos de cobro, Reglas de reserva, Usuarios y permisos, Plan.
  Mientras se está en cualquiera de esas pantallas, «Configuración» queda marcado como sección activa.
- Celular: barra inferior con Inicio, Calendario, Reservas y Pagos (Transferencias), más el menú completo.
- **Comunicaciones** queda como espacio conceptual (Etapa F): no se agregó una sección vacía.

## 2. Estados derivados (no se guardan)

`src/modules/booking/states.ts` calcula dos estados independientes a partir de la reserva y sus pagos.
No hay columnas nuevas ni tareas programadas: el paso del tiempo cambia el estado operativo, **nunca registra
un pago**.

| Operativo | Regla |
|---|---|
| Pendiente | `PENDING` y todavía vigente (incluye «Esperando transferencia» / «Transferencia informada») |
| Vencida | `PENDING` con plazo vencido |
| Confirmada | `CONFIRMED` y todavía no empezó |
| En curso | `CONFIRMED` entre inicio y fin |
| Finalizada | `CONFIRMED` ya terminada, o `COMPLETED` |
| Cancelada / Rechazada / No se presentó | según el estado guardado |

| Financiero | Regla (neto = señas + pagos − devoluciones) |
|---|---|
| Sin pagos | neto = 0 |
| Seña abonada | solo señas |
| Pago parcial | hay pagos además de la seña, neto < precio |
| Totalmente pagada | neto ≥ precio |
| Precio a confirmar | la reserva no tiene precio |

El **saldo** solo es exigible en reservas Confirmadas o Finalizadas. En canceladas, vencidas, rechazadas e
inasistencias se muestra «Cobrado $X» si algo se cobró, sin saldo (política vigente: no hay deuda exigible).
En toda la interfaz el estado se muestra con texto, no solo con color.

## 3. «Marcar como totalmente pagado»

Disponible en Inicio (agenda del día), Calendario (ficha rápida del turno), Reservas (columna Acción),
detalle de la reserva y Finanzas (lista de turnos terminados con saldo). Se muestra solo si la persona tiene
`payment.record` y la reserva tiene saldo exigible.

1. El botón abre una confirmación breve: importe, cliente y medio de pago (Efectivo por defecto).
2. El servidor (`settleBalance` en `payments.ts`) bloquea la reserva (`SELECT … FOR UPDATE`), **recalcula el
   saldo** y lo compara con el importe que vio la persona:
   - si cambió (otro pago entró en el medio) → `BALANCE_CHANGED`, no registra nada;
   - si ya está paga → `BOOKING_ALREADY_PAID`;
   - si no es exigible (pendiente, cancelada, inasistencia, sin precio) → `SETTLE_NOT_ALLOWED`.
3. Registra **un solo pago** por el saldo restante (tipo Pago, nota «Saldo total»), con fecha, hora y usuario,
   y lo audita como `booking.payment.settled` con el saldo previo.
4. Reutiliza las protecciones de la Etapa B: clave de idempotencia (un doble toque o reintento devuelve
   «ya estaba registrado: no se duplicó»), tope por saldo y aislamiento por complejo con RLS.
5. Al confirmar aparece un aviso global («Listo: se registraron $X…») que se mantiene aunque el botón
   desaparezca porque la reserva quedó saldada.

Los pagos parciales siguen disponibles: en el detalle quedan en el desplegable «Registrar otro pago (seña,
pago parcial o devolución)», abierto por defecto cuando la reserva no tiene saldo exigible ni pagos.

## 4. Facturación diaria e historial (Finanzas)

Dos perspectivas que **nunca se suman entre sí**:

**Actividad según fecha del turno** (`getActivity` en `src/modules/dashboard/activity.ts`): una sola consulta
SQL agrega por día local del complejo (`(starts_at AT TIME ZONE tz)::date`). Un turno que cruza la medianoche
cuenta en el día en que empieza.

- Facturación proyectada: precio de turnos Confirmados + Finalizados (las pendientes se informan aparte).
- Valor de turnos finalizados (terminados a la hora de la consulta, sin cron), cuántos quedaron totalmente pagos.
- Abonado: neto registrado para esos turnos, se haya cobrado el día que sea (una seña de la semana anterior
  suma en el día del turno).
- Saldo pendiente exigible y, dentro de él, lo que corresponde a turnos ya terminados.
- Canceladas/vencidas/rechazadas y su cobrado; inasistencias con su valor y lo cobrado, sin contarlas como deuda.

**Cobros según fecha de pago** (`getFinance`, Etapa B extendida): dinero registrado en esos días, por medio de
pago y con listado paginado. Las anulaciones borran el pago con auditoría, así que se corrigen solas en ambas
perspectivas.

Períodos: Hoy, Ayer, Esta semana, Semana anterior, Este mes, Mes anterior, Este año y rango personalizado
(máx. 366 días; semanas de lunes a domingo, en la zona del complejo). Filtros por cancha y deporte. Tabla por
día (por mes si el período supera 62 días) con barras proporcionales. CSV de ambas perspectivas (permiso
`data.export`, auditado). No se agregó caja, arqueo, inventario ni contabilidad.

**Inicio** muestra «Plata de hoy» con las mismas cifras del día (misma función) y un aviso discreto cuando hay
turnos terminados en los últimos 30 días con saldo sin registrar, con enlace a Reservas filtrado.

## 5. Pantallas

- **Inicio:** tres indicadores operativos (turnos de hoy, transferencias por verificar, pendientes), Plata de hoy,
  agenda del día con estados, cobro rápido y WhatsApp, próximos días y «Canchas ahora» (ocupada/libre).
- **Calendario:** cada turno muestra estado operativo y «Pagada» o «Saldo $X». Al tocarlo se abre una ficha
  rápida con contacto, importes, cobro y WhatsApp sin salir del calendario. Se mantiene arrastrar para mover;
  grilla de varias canchas en escritorio y agenda diaria en celular.
- **Reservas:** accesos rápidos (Todas, Próximas, Anteriores, Con saldo pendiente), filtro de pago, búsqueda.
  Columnas: turno, cliente, precio, seña, pagos adicionales, saldo, ambos estados y acción.
- **Transferencias:** datos de verificación destacados (titular, N.º de operación, fecha informada). Sin
  aprobación automática ni integración con Mercado Pago.
- **Clientes:** próximas reservas e historial con estados, inasistencias, total abonado y WhatsApp. Las cifras
  del cliente ahora cuentan todas sus reservas (antes se calculaban sobre las últimas 100).

## 6. Objetivos de eficiencia (clics y pantallas)

| Operación | Objetivo | Recorrido en el panel |
|---|---|---|
| Consultar disponibilidad | ~3 s | 0 clics en Inicio («Canchas ahora»); 1 clic en Calendario: chips «N libres» por cancha |
| Crear reserva manual | ~15 s | Tocar un hueco libre del Calendario (cancha y hora precargadas) → nombre y teléfono → Registrar: 2 clics + 2 campos |
| Registrar un saldo completo | ~5 s | «Cobrar $X» en la agenda de Inicio → «Registrar $X»: 2 clics, 0 cambios de pantalla (3 si se cambia el medio) |
| Aprobar transferencia verificada | ~5 s | Transferencias (1) → «Confirmar: el dinero llegó» → «Sí, verifiqué el pago»: 3 clics; la confirmación se conserva por ser una operación sensible |
| Resumen económico diario | ~3 s | 0 clics: «Plata de hoy» al abrir el panel; detalle en Finanzas → Hoy (1 clic) |

Son objetivos de usabilidad medidos en pasos, no tiempos cronometrados con usuarios reales.

## 7. Pruebas

| | Etapa B | Etapa C |
|---|---|---|
| Unitarias + integración | 313 | **324** (11 nuevas en `tests/integration/settle-activity-v2c.test.ts`) |
| E2E (Playwright, build de producción) | 38 | **39** (1 nueva, con varios escenarios) |
| Typecheck / lint (src y tests) / build | OK | OK |

Pruebas nuevas de integración: cobro exacto del saldo y auditoría; pagos parciales y luego total; reserva ya
pagada; saldo cambiado; 4 reintentos simultáneos con la misma clave (un solo pago) y dos cobros simultáneos con claves distintas (se registra uno, el otro recibe «ya pagada» o «saldo cambió»); inasistencia, cancelada y
sin precio no se pueden saldar; aislamiento entre complejos, permisos y validación; estados derivados;
períodos y zona horaria; escenario del día (medianoche, seña anterior, cobro, inasistencia, anulación, ambas
perspectivas); turnos terminados con saldo con filtros de cancha y deporte; agregación de 540 reservas.

E2E nueva (complejo futbol-norte): una reserva pendiente no ofrece el cobro total; al confirmarla aparece;
se cobra eligiendo Transferencia; queda «Totalmente pagada», con el pago «Saldo total» en el historial, deja de
figurar en «Con saldo pendiente» y aparece en «Pagada»; estados vacíos de Reservas y Finanzas; navegación
inferior en celular y lateral en escritorio; Configuración y su sección activa.

**Pruebas existentes modificadas (cambio intencional de comportamiento):**

- `dueño: turno fijo semanal … pago registrado a mano` y `responsive: el detalle de reserva …`: con saldo
  exigible, el detalle prioriza «Marcar como totalmente pagado» y el formulario de pago parcial queda dentro de
  un desplegable. Las pruebas ahora abren el desplegable antes de cargar el importe; el botón del formulario se
  busca por nombre exacto «Registrar» (el cobro total tiene otro nombre). La prueba responsive además verifica
  que el botón de cobro total quede dentro de la pantalla en los 6 anchos. Lo que verifican no cambió: el pago
  parcial se registra («Seña · Efectivo») y no hay desbordes.
- Ninguna otra prueba se tocó. La prueba de cliente sigue igual: para conservar su comportamiento, las próximas
  reservas del cliente se muestran también en tabla.

Revisión responsive: 24 pantallas del panel y públicas × 6 anchos (360, 390, 430, 768, 1024, 1440):
**0 desbordes horizontales** (`auditoria-responsive.txt` en el ZIP).

## 8. Migraciones y reversión

No hay migraciones. Para revertir la etapa alcanza con volver a la rama `v2-etapa-b` (59a3981); no queda nada
en la base que deshacer. Los cobros registrados con «Marcar como totalmente pagado» son pagos normales
(`kind = PAYMENT`) y se anulan como cualquier otro.

## 9. Limitaciones y decisiones pendientes

- **Política de cancelación e inasistencia por complejo (futuro, no implementado):** hoy una inasistencia
  conserva lo cobrado y no genera deuda. Una política futura podría definir por complejo si la seña se retiene,
  si se cobra un porcentaje o si la inasistencia bloquea nuevas reservas online. Requiere decisión comercial.
- Los datos de demostración del kit tienen muchos turnos terminados sin pagos registrados (efecto del
  generador de datos), por eso el aviso de saldo sin registrar muestra cifras altas en las capturas.
- «Canchas ahora» usa la hora del servidor al cargar la página; no se actualiza sola minuto a minuto.
- El rango personalizado de Finanzas se limita a 366 días.
- El límite de 10 ingresos por cuenta cada 15 minutos (Etapa anterior) obligó a que la E2E nueva use otra
  cuenta de prueba; no afecta el uso real.
