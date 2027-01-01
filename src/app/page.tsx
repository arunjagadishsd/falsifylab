import ConnectedWorkbench from "@/components/ConnectedWorkbench";
import { integrityGates } from "@/lib/integrity-gates";

export default function Home() {
  return <ConnectedWorkbench gates={integrityGates} />;
}
