import { ClienteDetalle } from "../../../_screens/ClienteDetalle";

export default async function DemoClientePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClienteDetalle id={decodeURIComponent(id)} />;
}
