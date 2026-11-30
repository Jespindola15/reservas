# TURNUP Deportes — Qué hace hoy (V2)

Solo funcionalidades que existen y están probadas. TURNUP **no cobra ni retiene dinero**: los pagos van directo a la cuenta del complejo.

## Para el complejo (panel web, también en el celular)

- **Calendario:** vista de día, semana y mes por cancha.
  - Crear reservas a mano, moverlas arrastrando, bloquear horarios y cargar feriados.
  - Turnos fijos semanales.
- **Reservas:** listado con filtros por estado, cancha, fechas y saldo.
  - Detalle de cada reserva con historial.
  - Confirmar, rechazar, reprogramar, cancelar y marcar ausente.
- **Cobros sin intermediarios:** seña fija o porcentual por transferencia al alias o CBU del complejo.
  - El jugador informa la transferencia y el complejo la verifica a mano; TURNUP no la confirma automáticamente.
  - Registro de efectivo, pagos parciales, saldo y devoluciones.
- **Finanzas:** lo cobrado, las señas y los saldos pendientes por período, cancha y deporte.
- **Estadísticas:** ocupación, horarios más pedidos, ausencias y cancelaciones.
- **Clientes:** fichas con historial, deuda, observaciones y detección de duplicados.
- **WhatsApp manual y gratuito:** mensajes listos para cada situación (confirmación, seña, recordatorio, saldo, cancelación, reprogramación).
  - Se pueden editar y se abren en WhatsApp; la persona toca Enviar. TURNUP no envía nada solo.
  - Plantillas propias del complejo.
  - Centro de **Comunicaciones**: a quién conviene escribir, con historial de copiado, abierto o marcado a mano como enviado.
  - **Compartir disponibilidad**: horarios libres reales para mandar a grupos, con el enlace público.
- **Emails automáticos** al jugador y al complejo: solicitud, datos para transferir, pago aprobado, confirmación, cambios, cancelaciones, recordatorios de 24 h y 2 h, y resumen diario. Cada aviso se puede apagar.
- **Equipo:** dueño, administrador y personal.
  - Solo el dueño cambia los datos bancarios.
  - El personal opera la agenda y los cobros, pero no ve la configuración.
- **Página pública propia:** `turnup…/tu-complejo`, con logo, portada, fotos, servicios, ubicación con «cómo llegar», opiniones y QR para imprimir.
- **Puesta en marcha guiada** en 7 pasos. Exportación a CSV.

## Para el jugador

- **Reserva sin cuenta ni app:** elige deporte, cancha, día y horario, ve el precio y carga nombre, teléfono y email.
- **Enlace privado de seguimiento:** el mismo que llega por email y por WhatsApp. Muestra estado, precio, abonado y saldo, y se actualiza solo. Desde ahí se informa la transferencia o se cancela dentro del plazo del complejo.
- **Cuenta opcional:** «Mis turnos», favoritos, opiniones y el directorio «Explorar» por ciudad, deporte y cercanía.
- **Instalable en el celular** (PWA).

## Lo que NO hace (para no prometerlo)

- No cobra con tarjeta ni con Mercado Pago, y no verifica transferencias automáticamente.
- No envía WhatsApp automáticos ni masivos.
- No cobra suscripciones automáticamente: el abono del complejo se registra a mano.
- No es caja, inventario ni contabilidad.
- No tiene app nativa en las tiendas (es una web instalable).
