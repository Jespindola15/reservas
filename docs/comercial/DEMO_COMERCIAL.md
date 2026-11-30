# Recorrido de demostración (5–10 minutos)

Usar **solo** el entorno de demostración: base aparte y complejo `demo-turnup` con datos ficticios. Nunca producción.

## Preparación del entorno (una vez)

- Base de demo separada: una rama `demo` de Neon o una base local.
- Correr `TURNUP_DEMO_ENV=1 MIGRATION_DATABASE_URL=… DATABASE_URL=… npm run demo:seed`. El script se niega a correr si la base tiene datos que no son de demo.
- Genera:
  - unas 330 reservas de 3 semanas atrás y 2 adelante: jugadas, canceladas, ausentes y próximas;
  - una transferencia por verificar, una esperando el pago y un pago parcial;
  - el dueño `demo@example.com` y el empleado `empleado.demo@example.com`. La contraseña se muestra una sola vez.

## Guion

1. **(1 min) El problema:** turnos por WhatsApp y planilla, señas que no se controlan, horarios que nadie publica.
2. **(2 min) El jugador:** abrir `/demo-turnup` en el celular.
   - Elegir cancha y horario: el precio está a la vista.
   - Reservar: aparece la seña y el alias del complejo.
   - Mostrar el **enlace de seguimiento**: estado, abonado y saldo, sin app ni cuenta.
3. **(3 min) El complejo:** panel del dueño.
   - **Inicio:** lo pendiente de hoy.
   - **Transferencias:** aprobar la de «Lucía» y ver cómo cambia su enlace.
   - **Calendario:** cargar una reserva a mano y moverla arrastrando.
   - **Reserva:** cobrar el saldo y enviar un WhatsApp con el mensaje armado.
4. **(1 min) Comunicaciones:** «Para contactar» y **Compartir disponibilidad** a un grupo.
5. **(1 min) Números:** **Finanzas** (cobrado y saldos) y **Estadísticas** (ocupación y horarios pico).
6. **(1 min) Puesta en marcha:** 7 pasos guiados con QR para imprimir. El dinero va directo a la cuenta del complejo; TURNUP no intermedia.

Cerrar con lo que **no** hace, para no sobreprometer (`FUNCIONALIDADES.md`), y con la incorporación en 30–60 minutos (`ALTA_DE_CLIENTES.md`).
