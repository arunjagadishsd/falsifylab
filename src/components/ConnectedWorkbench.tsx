"use client";

import type { IntegrityGate } from "@/lib/contracts";
import { useWorkbenchViewModel } from "@/lib/workbench-view-model";
import FalsifyLabWorkbench from "./FalsifyLabWorkbench";

export default function ConnectedWorkbench({ gates }: { gates: readonly IntegrityGate[] }) {
  return <FalsifyLabWorkbench model={useWorkbenchViewModel(gates)} />;
}
