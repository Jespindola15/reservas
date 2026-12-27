"use client";

import Link from "@/components/Link";
import ui from "@/components/ui.module.css";
import { Icon } from "@/components/shell/icons";
import { publicCourts, fromPrice } from "@/demo/domain/public";
import { formatMoney } from "@/modules/booking/pricing";
import { formatLocalDateTime } from "@/modules/booking/time";
import { useDemo } from "../_state/DemoProvider";
import { BookingFlow } from "./BookingFlow";
import { PHOTOS, photoForSport } from "./photos";
import styles from "./extra.module.css";

const SPORT: Record<string, string> = { PADEL: "Pádel", FOOTBALL_5: "Fútbol 5", FOOTBALL_7: "Fútbol 7" };

/** Página pública del complejo (réplica de `/[slug]`) alimentada por el mismo estado local que el panel. */
export function Complejo() {
  const { view } = useDemo();
  const t = view.tenant;
  const courts = publicCourts(view);
  const sports = [...new Set(courts.map((c) => c.sport))];
  const reviews = [...view.reviews].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const avg = reviews.length ? reviews.reduce((a, r) => a + r.rating, 0) / reviews.length : null;
  const ps = view.paymentSettings;
  const deposit = ps.depositType === "PERCENT" && ps.depositValue > 0 ? `Seña del ${ps.depositValue} % del turno.` : ps.depositType === "FIXED" && ps.depositValue > 0 ? `Seña de ${formatMoney(ps.depositValue, t.currency)}.` : ps.depositType === "FULL" ? "Se transfiere el total del turno al reservar." : null;
  const mine = view.bookings.filter((b) => b.source === "ONLINE" && b.id.startsWith("v-bk")).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const firstName = (id: string) => (view.customers.find((c) => c.id === id)?.name ?? "Jugador").split(/\s+/)[0];
  const cover = sports.includes("FOOTBALL_7") || sports.includes("FOOTBALL_5") ? PHOTOS.futAbierta : PHOTOS.padel;

  return (
    <>
      <section className={styles.cover} aria-label={`Presentación de ${t.name}`} data-tour="pub-header">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.coverImg} src={cover.src} alt={cover.alt} width={cover.w} height={cover.h} fetchPriority="high" />
        <div className={styles.coverInner}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={styles.logoImg} src="/demo/arena-norte-logo.svg" alt={`Logo ficticio de ${t.name}`} width={76} height={76} />
          <div className={styles.coverText}>
            <p className={ui.eyebrow}>Reservá online · {sports.map((s) => SPORT[s]).join(" y ")}</p>
            <h1>{t.name}</h1>
            <p>{t.description}</p>
            <div className={styles.badges}>
              <span className={styles.badge}><Icon name="mapPin" size={14} />{t.address}, {t.city}</span>
              {avg !== null ? <span className={styles.badge}>★ {avg.toFixed(1)} · {reviews.length} opiniones verificadas</span> : null}
              <span className={styles.badge}>{courts.length} canchas disponibles</span>
            </div>
            <p className={styles.fictional}>Complejo ficticio creado para esta demostración. Las fotos son ilustrativas y no corresponden a un establecimiento real.</p>
          </div>
        </div>
      </section>

      <div className={styles.wrap}>
      <div className={styles.grid}>
        <div id="reservar">
          {courts.length === 0 ? <p className={`${ui.alert} ${ui.alertWarn}`}>Todavía no hay canchas habilitadas para reservar.</p> : <BookingFlow />}
        </div>
        <aside className={styles.side} aria-label="Información del complejo">
          {mine.length ? (
            <section className={ui.card} aria-labelledby="mis-reservas" data-testid="my-bookings">
              <h2 id="mis-reservas" className={styles.sectionTitle}>Tus reservas en esta demo</h2>
              <div className={styles.myBookings}>
                {mine.map((b) => (
                  <Link key={b.id} href={`/demo/reserva/${b.code}`}><span>{b.code} · {formatLocalDateTime(new Date(b.startsAt), t.timezone)}</span><span className={ui.faint}>{b.status === "PENDING" ? "Pendiente" : b.status === "CONFIRMED" ? "Confirmada" : b.status === "CANCELLED" ? "Cancelada" : b.status === "EXPIRED" ? "Vencida" : b.status === "REJECTED" ? "Rechazada" : b.status}</span></Link>
                ))}
              </div>
            </section>
          ) : null}
          <section className={ui.card} aria-label="Servicios">
            <h2 className={styles.sectionTitle}>Servicios</h2>
            <ul style={{ display: "flex", flexWrap: "wrap", gap: 6, listStyle: "none", padding: 0, margin: 0 }}>{t.services.map((s) => <li key={s} style={{ padding: "4px 10px", borderRadius: 999, background: "var(--surface-3)", fontSize: "var(--fs-sm)" }}>{s}</li>)}</ul>
          </section>
          <section className={ui.card} aria-label="Canchas y precios">
            <h2 className={styles.sectionTitle}>Canchas y precios</h2>
            {courts.map((c) => {
              const p = photoForSport(c.sport); const from = fromPrice(c);
              return (
                <div key={c.id} className={styles.courtRow} data-testid="public-court">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.sm} alt="" width={72} height={54} loading="lazy" />
                  <span><span className={styles.courtName}>{c.name} <span className={ui.faint}>· {SPORT[c.sport]}</span></span><span className={styles.courtMeta}>{[c.surface, c.covered ? "Techada" : "Descubierta", `${c.capacity} por equipo`].join(" · ")}</span></span>
                  <strong className={styles.courtPrice}>{from !== null ? <>desde {formatMoney(from, t.currency)}<br /><span className={ui.faint}>el turno</span></> : "a confirmar"}</strong>
                </div>
              );
            })}
          </section>
          <section className={ui.card} aria-labelledby="politicas">
            <h2 id="politicas" className={styles.sectionTitle}>Políticas de reserva</h2>
            {deposit ? <p style={{ margin: "0 0 0.4rem" }}><strong>{deposit}</strong> {t.depositNote}</p> : null}
            <p className={ui.muted} style={{ margin: 0 }}>{t.cancellationPolicy}</p>
          </section>
          <section className={ui.card} aria-label="Galería">
            <h2 className={styles.sectionTitle}>Instalaciones</h2>
            <div className={styles.gallery}>
              {[PHOTOS.padel, PHOTOS.futTechada, PHOTOS.futAbierta].map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.src} src={p.sm} alt={p.alt} width={213} height={160} loading="lazy" title={p.credit} />
              ))}
            </div>
          </section>
          {reviews.length ? (
            <section className={ui.card} aria-labelledby="opiniones">
              <h2 id="opiniones" className={styles.sectionTitle}>Opiniones</h2>
              <ul className={styles.reviewList}>
                {reviews.slice(0, 4).map((r) => (
                  <li key={r.id}>
                    <span><span className={styles.stars} aria-label={`${r.rating} de 5`}>{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span> <strong>{firstName(r.customerId)}</strong></span>
                    <span>{r.comment}</span>
                    {r.reply ? <span className={ui.faint}>Respuesta del complejo: {r.reply}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
      </div>
    </>
  );
}
