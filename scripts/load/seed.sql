-- Datos sintéticos de carga: 100 complejos × 5 canchas, 90 días pasados + 30 futuros.
SET session_replication_role = DEFAULT;
DELETE FROM tenants WHERE slug LIKE 'carga-%';
INSERT INTO tenants (id, slug, name, timezone, status)
SELECT gen_random_uuid(), 'carga-' || lpad(i::text, 3, '0'), 'Complejo Carga ' || i, 'America/Argentina/Buenos_Aires', 'ACTIVE'
FROM generate_series(1, 100) i;

INSERT INTO courts (id, tenant_id, name, sport, slot_step_minutes, allowed_durations, base_price, sort_order)
SELECT gen_random_uuid(), t.id, 'Cancha ' || c, (CASE WHEN c <= 3 THEN 'FOOTBALL_5' ELSE 'PADEL' END)::"SportType", 60, '{60,90}', 4000000, c
FROM tenants t, generate_series(1, 5) c WHERE t.slug LIKE 'carga-%';

INSERT INTO court_schedule_rules (tenant_id, court_id, weekday, open_minute, close_minute)
SELECT c.tenant_id, c.id, w, 480, 1440 FROM courts c JOIN tenants t ON t.id = c.tenant_id, generate_series(1, 7) w WHERE t.slug LIKE 'carga-%';

INSERT INTO court_price_rules (tenant_id, court_id, duration_minutes, amount)
SELECT c.tenant_id, c.id, d, d * 70000 FROM courts c JOIN tenants t ON t.id = c.tenant_id, unnest('{60,90}'::int[]) d WHERE t.slug LIKE 'carga-%';

INSERT INTO customers (id, tenant_id, contact_key, name, phone)
SELECT gen_random_uuid(), t.id, 'tel:54911' || lpad(n::text, 8, '0'), 'Cliente ' || n, '+54911' || lpad(n::text, 8, '0')
FROM tenants t, generate_series(1, 400) n WHERE t.slug LIKE 'carga-%';

-- Reservas: cada cancha, cada día, cada hora 08–23 con 50 % de ocupación (sin solapes: 60 min en grilla horaria).
INSERT INTO bookings (tenant_id, court_id, customer_id, code, status, source, starts_at, ends_at, duration_minutes, price_amount, currency, customer_name, created_at)
SELECT c.tenant_id, c.id,
       (SELECT id FROM customers cu WHERE cu.tenant_id = c.tenant_id OFFSET floor(random() * 400)::int LIMIT 1),
       upper(substr(translate(encode(gen_random_bytes(8), 'base64'), '+/=01IO', 'ABCDEFG'), 1, 8)),
       (CASE WHEN d < 0 THEN (CASE WHEN random() < 0.08 THEN 'CANCELLED' ELSE 'COMPLETED' END) ELSE 'CONFIRMED' END)::"BookingStatus",
       (CASE WHEN random() < 0.6 THEN 'ONLINE' ELSE 'MANUAL' END)::"BookingSource",
       s, s + interval '60 minutes', 60, 4200000, 'ARS', 'Cliente', s - interval '2 days'
FROM courts c JOIN tenants t ON t.id = c.tenant_id,
     generate_series(-90, 30) d, generate_series(8, 23) h,
     LATERAL (SELECT ((date_trunc('day', now() AT TIME ZONE 'America/Argentina/Buenos_Aires') + make_interval(days => d, hours => h)) AT TIME ZONE 'America/Argentina/Buenos_Aires') AS s) x
WHERE t.slug LIKE 'carga-%' AND random() < 0.5
ON CONFLICT DO NOTHING;

-- Pagos: seña en 60 % y pago del saldo en 80 % de las jugadas.
INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, paid_at)
SELECT b.tenant_id, b.id, 'DEPOSIT', 'TRANSFER', 1000000, b.starts_at - interval '1 day' FROM bookings b JOIN tenants t ON t.id = b.tenant_id WHERE t.slug LIKE 'carga-%' AND random() < 0.6;
INSERT INTO booking_payments (tenant_id, booking_id, kind, method, amount, paid_at)
SELECT b.tenant_id, b.id, 'PAYMENT', 'CASH', 3200000, b.ends_at FROM bookings b JOIN tenants t ON t.id = b.tenant_id WHERE t.slug LIKE 'carga-%' AND b.status = 'COMPLETED' AND random() < 0.8;
ANALYZE;
