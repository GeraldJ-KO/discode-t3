import { createContext, useContext, type ReactNode } from "react";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";

export type NamedModel = { name: string; modelSelection: ModelSelection; description: string };
export const NamedModels = createContext<readonly NamedModel[]>([]);
export const ThreadHeaderExtras = createContext<ReactNode>(null);
export type ThreadPanelSlot = {
  content: ReactNode;
  detailsOpen: boolean;
  toggleDetails: () => void;
};
export const ThreadPanelSlot = createContext<ThreadPanelSlot | null>(null);

export function ThreadHeaderActions() {
  return useContext(ThreadHeaderExtras);
}
