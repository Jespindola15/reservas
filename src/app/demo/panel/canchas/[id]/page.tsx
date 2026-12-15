import { CanchaDetalle } from "../../../_screens/CanchaDetalle";

export default async function DemoCanchaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CanchaDetalle id={decodeURIComponent(id)} />;
}
