import type { Metadata } from "next";
import { Transferencias } from "../../_screens/Transferencias";

export const metadata: Metadata = { title: "Transferencias por verificar" };
export default function Page() { return <Transferencias />; }
