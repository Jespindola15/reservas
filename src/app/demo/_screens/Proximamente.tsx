import { BASE, Icon, Link, ui } from "../_ui/kit";

export function Proximamente({ title }: { title: string }) {
  return (
    <div className={ui.stack}>
      <header><p className={ui.eyebrow}>Demo</p><h1>{title}</h1></header>
      <div className={ui.empty}>
        <Icon name="settings" size={28} />
        <span>Este módulo no está incluido en esta versión de la demo.</span>
        <Link className={`${ui.button} ${ui.buttonSmall}`} href={BASE}>Volver al inicio</Link>
      </div>
    </div>
  );
}
