import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { DragEvent } from "react";

const format = "application/x-discode-chat";
let source: ScopedThreadRef | null = null;

export function startChatDrag(event: DragEvent, thread: ScopedThreadRef) {
  source = thread;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(format, thread.threadId);
}

export function draggedChat(event: DragEvent) {
  return event.dataTransfer.types.includes(format) ? source : null;
}

export function endChatDrag() {
  source = null;
}
