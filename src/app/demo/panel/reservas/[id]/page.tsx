import { ReservaDetalle } from "../../../_screens/ReservaDetalle";

export default async function DemoReservaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReservaDetalle id={decodeURIComponent(id)} />;
}
