import type { Metadata } from "next";
import { Complejo } from "../_public/Complejo";
import { PublicShell } from "../_public/PublicShell";

export const metadata: Metadata = { title: "Arena Norte — Reservá tu turno" };

/** Página pública ficticia del complejo: 100% local, sin peticiones ni sesión. */
export default function ComplejoPage() {
  return <PublicShell fullBleed><Complejo /></PublicShell>;
}
