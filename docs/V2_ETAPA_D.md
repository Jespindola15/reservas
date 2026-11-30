# TURNUP V2 · Etapa D: núcleo de WhatsApp y enlace privado

Rama `v2-etapa-d`, sobre `v2-etapa-c`. Sin despliegue, sin push y **sin migraciones**.

Alcance acordado: el núcleo. La integración de WhatsApp después de cada operación (alta manual, reprogramación,
cancelación, cobro, transferencias, Inicio) es la Etapa E; las plantillas editables por complejo y el centro de
comunicaciones, la Etapa F.

## 1. Mensajes armados en el servidor

`src/modules/messaging/booking-messages.ts` (textos, puro y probado) y `src/modules/messaging/service.ts`
(carga datos actuales con RLS del complejo).

| Mensaje | Cuándo se ofrece |
|---|---|
| Pedido de seña | Pendiente esperando transferencia, todavía no informada |
| Confirmación | Confirmada, antes de empezar |
| Recordatorio del turno | Confirmada, antes de empezar |
| Recordatorio de saldo | Saldo exigible > 0 (confirmada, en curso o finalizada) |
| Pago completo | Totalmente pagada |
| Contacto general | Siempre |

El primero de la lista es el sugerido (con saldo y turno terminado, el saldo va primero).

- **Seña pedida ≠ seña verificada:** el pedido de seña usa el importe a transferir (no es dinero recibido) y
  aclara que «la confirmación queda sujeta a que verifiquemos el pago». «Abonado» solo cuenta pagos registrados.
- **Nada inventado:** sin precio no hay importes; sin pagos no hay «Abonado»; sin alias se remite al enlace,
  donde están los datos para transferir; la dirección aparece solo si existe. El alias es el que vio el jugador
  al reservar (copia congelada de la reserva), no uno cambiado después.
- **Fechas en la zona del complejo:** «hoy», «mañana» o «el sábado 5/12».
- **Datos cargados por personas:** se quitan saltos de línea, caracteres de control y marcas invisibles de
  dirección (no se puede inyectar texto); largo máximo 1200 caracteres.

## 2. Enlace privado: el mismo del correo

`trackingUrl(slug, code, bookingId)` en `public-access.ts` es ahora el único armado del enlace absoluto: lo usan
el correo (`notifications/render.ts`) y WhatsApp. Es el token HMAC existente (sin tabla, sin tokens nuevos);
verificado por prueba: el texto del mensaje, el correo de confirmación y la página privada usan el mismo enlace.

El enlace solo lo ven personas del complejo con acceso a la reserva (pantallas del panel). Viaja dentro del texto
del mensaje porque ese es su propósito: llegar al jugador.

## 3. Redactor de WhatsApp en el panel

`src/components/whatsapp/WhatsAppComposer.tsx`, hoy en el **detalle de la reserva** y en la **ficha rápida del
calendario**:

- tipos de mensaje como opciones, vista previa editable, contador, «Restaurar texto»;
- «Copiar mensaje» (si el navegador no da permiso, deja el texto seleccionado);
- «Abrir WhatsApp»: `https://wa.me/<número>?text=<texto codificado>` en pestaña nueva con `noopener noreferrer`;
  se abre solo cuando la persona lo toca;
- si el teléfono falta, es inválido o ambiguo, lo dice y **solo ofrece copiar**: nunca se inventa un número;
- aclara que TURNUP no envía mensajes y que abrir WhatsApp no significa que se haya enviado;
- si la reserva cambia (se confirma, entra un pago) el redactor se reinicia con los textos nuevos.

Los accesos rápidos existentes (agenda de Inicio, Transferencias, Clientes) siguen con su enlace directo; pasan al
redactor en la Etapa E.

## 4. Teléfonos (auditoría del helper)

`parsePhone` ya cubría Argentina, internacionales sin anteponer 54, prefijos 0/15/9 e internos. Se agregó:
dígitos de ancho completo («１１ ５５５５ １２３４») y marcas invisibles de dirección que traen los contactos
copiados del celular. Dos números juntos, «tel:…» o «wa.me/…» siguen sin adivinarse.

## 5. Página privada del jugador

- Muestra **Abonado** (pagos registrados por el complejo) y **Saldo a pagar en el complejo**, además del estado.
- **Actualización:** botón «Actualizar» con la hora de la última actualización; al volver a la pestaña (si pasaron
  30 s) y, con la pestaña visible, cada 60 s con espaciado progresivo hasta 5 min. Se detiene con la pestaña
  oculta y cuando la reserva ya no puede cambiar. Presupuesto muy por debajo del límite existente de la página
  (60 consultas cada 10 min por IP, verificado en el código). Sin infraestructura en tiempo real.
- **Token:** la página mantiene `noindex` y `referrer: no-referrer`; la política global es
  `strict-origin-when-cross-origin`; no hay analytics; el registro de errores no guarda URLs; el service worker no
  cachea páginas. Las capturas de esta etapa tapan el token.

## 6. Pruebas

| | Etapa C | Etapa D |
|---|---|---|
| Unitarias + integración | 324 | **342** (18 nuevas) |
| E2E | 39 | **40** (1 nueva) |
| Typecheck / lint / build | OK | OK |
| Responsive 24 pantallas × 6 anchos | 0 desbordes | 0 desbordes |

- Unitarias (`booking-messages.test.ts`, `whatsapp.test.ts`): cada tipo de mensaje, datos faltantes, seña con y
  sin alias, zona horaria (hoy/mañana/día, madrugada), limpieza de datos, largo máximo, tipos por estado;
  Unicode, emojis, saltos de línea y símbolos de URL codificados; dígitos de ancho completo y marcas invisibles.
- Integración (`whatsapp-link-v2d.test.ts`): mismo enlace que el correo y válido en la página sin sesión;
  teléfono inválido; aislamiento entre complejos; alias congelado; transición seña → confirmación con lo
  abonado; saldo y pago completo; cancelada; la página privada refleja abonado y saldo.
- E2E nueva: redactor con vista previa, edición, restaurar, otro tipo, copiar, enlace wa.me exacto; el jugador
  abre el enlace del mensaje sin sesión y, tras registrar una seña en el panel, la ve con «Actualizar».
- **E2E existente adaptada (cambio intencional):** la del turno fijo verificaba un enlace «WhatsApp» directo en
  el detalle; ahora abre el redactor y verifica el enlace «Abrir WhatsApp» con el mismo número y formato.
- En una corrida, la prueba del mapa (ubicación, previa a esta etapa) falló de forma transitoria y arrastró a la
  del superadministrador (comparten una sesión de 2 pasos); al repetir, las 40 pasaron sin cambios de código.

## 7. Migraciones y reversión

Ninguna. Revertir = volver a `v2-etapa-c`.

## 8. Limitaciones y para decidir

- Los textos son predeterminados; editarlos por complejo es la Etapa F.
- No hay historial de mensajes (preparado / abierto / marcado como enviado): queda para el centro de
  comunicaciones (F), que debe distinguir esos estados sin presentar la apertura como envío.
- Una reserva pendiente de aprobación (sin transferencia) solo ofrece «Contacto general»; «Reserva recibida» es
  un tipo de la Etapa F.
- Para teléfonos de otros países sin «+», el complejo debe cargarlos con código de país (no se adivina).
