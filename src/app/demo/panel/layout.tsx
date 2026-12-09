import { DemoPanelShell } from "../_ui/DemoPanelShell";

export default function DemoPanelLayout({ children }: { children: React.ReactNode }) {
  return <DemoPanelShell>{children}</DemoPanelShell>;
}
