# TURNUP V2 · Etapa E: WhatsApp integrado en la operación

Rama `v2-etapa-e`, sobre `v2-etapa-d` (c4c2ec1). Sin despliegue, sin push y **sin migraciones**.
WhatsApp sigue siendo gratuito y manual: enlaces `wa.me`; TURNUP no envía, no registra envíos y no afirma que
un mensaje se envió, entregó o leyó.

## 1. Redactor único

- **Un solo redactor por panel** (`components/whatsapp/WhatsAppHost.tsx`), montado una vez en el layout del
  panel. Todos los botones y avisos lo abren con `openWhatsApp({ slug, bookingId | customerId, prefer? })`.
- **Datos siempre del servidor y del momento:** al abrirse llama a `prepareWhatsAppAction`
  (`app/panel/[slug]/whatsapp-actions.ts`), que re-autentica, re-autoriza (`booking.read` o `customer.read`,
  por complejo y con RLS), valida el pedido (`.strict()`: solo identificadores) y arma importes, estados,
  teléfono y enlaces. El navegador no aporta importes, estados, destinatarios ni textos.
- `prefer` (el mensaje de la operación recién hecha) solo elige entre los mensajes válidos para el estado real;
  un valor inventado o contradictorio se ignora.
- Permite: ver el destinatario y la reserva, elegir el tipo, ver y editar el texto, restaurarlo, copiarlo, abrir
  WhatsApp y cerrar. Sin teléfono válido (falta, inválido o ambiguo): solo copiar; nunca un enlace a un número
  inventado.
- Se eliminaron el redactor armado en la página (`WhatsAppComposer`, `BookingWhatsApp`) y todos los enlaces
  directos con saludos simples del panel.

## 2. Catálogo (`modules/messaging/booking-messages.ts`)

| Mensaje | Se ofrece cuando | Notas |
|---|---|---|
| Reserva recibida | Pendiente de aprobación, o transferencia informada | Con transferencia informada: «vamos a verificar», nunca «aprobada» |
| Confirmación | Confirmada, antes de empezar | |
| Pedido de seña | Esperando transferencia, no informada | Seña pedida ≠ abonada; alias congelado de la reserva |
| Recordatorio de seña | Igual que el pedido | Plazo real (vencimiento de la reserva) |
| Transferencia aprobada | Confirmada con transferencia verificada | Importe verificado, total, abonado, saldo |
| Transferencia rechazada | Rechazada en el flujo de transferencia | Distinta de cancelación; motivo del complejo |
| Recordatorio del turno | Confirmada, antes de empezar | Saldo y dirección si existen |
| Recordatorio de saldo | Saldo exigible > 0 | |
| Pago parcial | Hay saldo y un cobro registrado | No se ofrece si lo único abonado es la transferencia verificada |
| Pago completo | Totalmente pagada | Texto del ejemplo aprobado |
| Cancelación | Cancelada | Motivo solo si canceló el complejo (igual que el correo); devolución solo con registro real |
| Reprogramación | La última reprogramación auditada es la que dejó el horario actual | «Antes» sale de la auditoría; si no coincide, no se ofrece |
| Reserva vencida | Vencida | Enlace público para volver a reservar |
| Solicitud rechazada | Rechazada (sin transferencia) | Motivo del complejo |
| Ubicación (de la reserva) | Pendiente o confirmada, con dirección o mapa | Sin enlace privado |
| Contacto | Siempre (reserva) | |
| Contacto general · Enlace para reservar · Ubicación | Ficha del cliente, sin reserva elegida | Sin datos ni enlaces privados de reservas |

Los mensajes de una reserva llevan el **mismo enlace privado del correo** (`trackingUrl`, token HMAC existente;
sin cambios en tokens ni en `BETTER_AUTH_SECRET`). Disponibilidad y promociones quedan para F y G.

## 3. Integraciones por pantalla y operación

| Dónde | Qué se agregó | Sugerido |
|---|---|---|
| Inicio · Agenda de hoy | Un botón de WhatsApp por fila | Según el estado (con saldo y turno terminado: saldo) |
| Inicio · Próximos días | Un botón por fila | Según el estado |
| Inicio · **Para contactar** (nuevo) | Pendientes, transferencias por informar/verificar y terminados con saldo (últimos 30 días), un botón por fila | Recordatorio de seña / reserva recibida / saldo |
| Calendario · ficha rápida | Redactor unificado (todos los tipos según el estado) | Según el estado |
| Calendario · arrastrar | Tras mover: «Comunicar por WhatsApp» en el aviso | Reprogramación |
| Reservas · listado | Botón por fila en «Acción» | Según el estado |
| Reservas · detalle | Botón en «Jugador» + avisos tras confirmar, rechazar, cancelar y reprogramar | La operación hecha |
| Pagos (detalle, Inicio, Reservas, Finanzas) | Tras «Marcar como totalmente pagado» o registrar un pago: aviso global con «Comunicar por WhatsApp» | Pago completo / pago parcial |
| Transferencias | Botón por tarjeta + avisos tras aprobar o rechazar | Transferencia aprobada / rechazada |
| Clientes · listado y ficha | Redactor del cliente: mensajes generales o una reserva elegida explícitamente | Contacto general |
| Finanzas (solo `stats.read`) | Botón en terminados con saldo y en cada cobro | Saldo / según el estado |

**Avisos posteriores:** solo aparecen si la operación terminó bien. Los que llegan por URL tras redirigir
(`?ok=…`, `?verificada=…`, `?rechazada=…`) se muestran solo si la reserva está en el estado que esa operación
deja (una URL fabricada no muestra «Reserva confirmada»). Los de cobros viajan en el resultado de la acción
(`ActionResult.whatsapp`, solo identificadores) al aviso global, que sobrevive aunque el botón original
desaparezca y queda hasta que se cierre. Cerrar el aviso o el redactor no deshace nada; los correos automáticos
siguen igual. Un reintento idempotente de cobro no ofrece comunicar nada (no hubo cobro nuevo).

## 4. Pruebas intermitentes de la Etapa D

| Prueba | Causa | Corrección | Evidencia |
|---|---|---|---|
| Ubicación (mapa) | Carrera: el contenedor del mapa es visible antes de que Leaflet termine de iniciarse; un clic en ese intervalo se pierde. El rastro de la falla reproducida muestra el clic ~600 ms antes de que Leaflet pidiera sus teselas. | El mapa expone `data-ready`/`aria-busy`; la prueba espera `data-ready="true"` antes de tocar. | Con CPU al 100 %: versión anterior 4 fallas en 120 repeticiones; versión corregida 0 en 80. |
| Superadministrador | El secreto TOTP y la última ventana usada vivían en memoria del proceso de pruebas. Si cualquier prueba anterior falla, Playwright descarta el proceso: el secreto se pierde mientras la base conserva el segundo factor activado → `totp(null)` y fallas en cadena. | Estado en un archivo de la corrida (`tests/e2e/state.ts`, fuera del repo, lo borra global-setup). | Reproducción: prueba fallida forzada → en el proceso nuevo la memoria quedó vacía y el inicio de sesión con el archivo funcionó. |
| `TRUNCATE` en global-setup (nueva, observada en esta etapa) | Deadlock 40P01 de PostgreSQL al vaciar la base mientras otra conexión usaba las mismas tablas (probablemente el programador de vencimientos del servidor de pruebas). | Reintento acotado solo ante 40P01. | Una corrida falló así; las siguientes no. |
| Portada/explorar (nueva, observada en esta etapa) | Probable: la caché de datos de Next (`unstable_cache`, 5 min) vive en `.next/cache` y la comparten el servidor de pruebas y el kit de demostración (otra base). Se observó una entrada escrita por el servidor del kit con complejos de la base de pruebas. No se pudo reproducir a voluntad. | El servidor de pruebas vacía `.next/cache/fetch-cache` antes de arrancar. | Corridas posteriores completas en verde. |

Que una prueba pase al repetirla no se tomó como solución: las dos primeras tienen causa demostrada; las dos
últimas se documentan como probables.

## 5. Pruebas

| | Etapa D | Etapa E |
|---|---|---|
| Unitarias + integración | 342 | **364** (22 nuevas) |
| E2E | 40 | **42** (2 nuevas) |
| Typecheck / lint / build | OK | OK |
| Responsive (24 pantallas × 6 anchos) | 0 desbordes | 0 desbordes |

- Unitarias (`messages-catalog-v2e.test.ts`): catálogo completo, coherencia con el estado (no pedir seña
  abonada, no recordar saldo pagado, no confirmar cancelada, no «aprobada» pendiente), datos faltantes,
  devoluciones solo con registro, mensajes generales sin datos privados, sugerencia no forzable.
- Integración (`whatsapp-flows-v2e.test.ts`): confirmar, aprobar y rechazar transferencias, reprogramar
  (anterior desde la auditoría; dato inconsistente → no se ofrece), cancelar (motivo según quién canceló;
  devolución real), pago parcial y completo, cliente con varias reservas, aislamiento entre complejos, acciones
  con autorización real (validación estricta, otro complejo rechazado, personal habilitado), cobro fallido sin
  confirmación ni oferta, reintento sin oferta, el registro financiero no depende del mensaje.
- E2E nuevas: (1) aprobar y rechazar transferencias, reprogramar, pago parcial, pago total y cancelar, cada uno
  con su aviso y el mensaje correcto, enlace privado y `wa.me`, cerrar sin afectar, aviso falso por URL
  ignorado; (2) cliente con dos reservas (mensajes generales sin datos privados, elección explícita de una
  reserva) e Inicio en celular (un botón por fila, redactor dentro de la pantalla).
- Ninguna prueba envía mensajes ni abre `wa.me`: solo se leen los enlaces.

**Pruebas existentes modificadas (cambios intencionales, documentados en cada una):** `booking-messages.test.ts`
(texto de «pago completo» según el ejemplo aprobado; tipos ofrecidos con el catálogo ampliado),
`whatsapp-link-v2d.test.ts` (una cancelada ahora ofrece «Cancelación»), `flows.spec.ts` (espera del mapa;
secreto TOTP en archivo). Ninguna se cambió solo para que pase: el comportamiento nuevo está probado aparte.

## 6. Migraciones y reversión

Ninguna. Revertir = volver a `v2-etapa-d`.

## 7. Limitaciones

- Plantillas editables por complejo, centro de comunicaciones e historial de mensajes: Etapa F.
- La auditoría se consulta por reserva sin un índice por entidad (hoy usa el índice por complejo y fecha);
  con mucho historial puede convenir un índice `(tenant_id, entity_id)` — requiere migración, no se hizo.
- «Para contactar» muestra hasta 5 pendientes y 5 terminados con saldo (con enlaces a los listados completos).
- La sugerencia depende del estado actual: si otra persona cambia la reserva mientras el aviso está abierto, el
  redactor mostrará el mensaje que corresponda al estado nuevo.
