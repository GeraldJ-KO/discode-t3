import { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import type { ComposerThreadTarget } from "../composerDraftStore";
import { readLocalStorageValue, useLocalStorage } from "../hooks/useLocalStorage";

export const aliasPattern = /^[a-z][a-z0-9_-]{0,31}$/i;
const SavedAgents = Schema.Array(Schema.Struct({
  name: Schema.String.check(Schema.isPattern(aliasPattern)),
  ref: ScopedThreadRef,
}));
const key = "discode.named-threads.v1";
export type AgentAddress = typeof SavedAgents.Type[number];
const empty: readonly AgentAddress[] = [];
export const useAgents = () => useLocalStorage(key, empty, SavedAgents);
export const sameThread = (a: ScopedThreadRef, b: ScopedThreadRef) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

export type AddressRequest = { name: string; text: string; blocked: boolean };

// A colon distinguishes a named destination from T3's @file syntax. Never send
// to a different thread from here. The panel offers to copy plain text for review.
export function previewAddress(
  prompt: string,
  from: ComposerThreadTarget,
  hasContext: () => boolean,
) {
  const team = /^((?:@[a-z][a-z0-9_-]{0,31}[ \t,]+)+@[a-z][a-z0-9_-]{0,31}):(?:\s+|$)/i.exec(prompt);
  if (team && !readLocalStorageValue("discode:native-sidebar", false, Schema.Boolean)) {
    const name = team[1]!.split(/[ \t,]+/).map(s => s.slice(1)).join(",");
    const detail: AddressRequest = { name, text: prompt.slice(team[0].length), blocked: hasContext() };
    window.dispatchEvent(new CustomEvent("discode:team", { detail }));
    return true;
  }
  const match = /^@([a-z][a-z0-9_-]{0,31}):(?:\s+|$)/i.exec(prompt);
  if (!match) return false;
  if (readLocalStorageValue("discode:native-sidebar", false, Schema.Boolean)) return false;
  const name = match[1]!;
  const addresses = readLocalStorageValue(key, empty, SavedAgents);
  const candidates = addresses.filter((a) => a.name.toLowerCase() === name.toLowerCase());
  if (candidates.length === 1 && typeof from !== "string" && sameThread(candidates[0]!.ref, from)) {
    return false;
  }
  const detail: AddressRequest = { name, text: prompt.slice(match[0].length), blocked: hasContext() };
  window.dispatchEvent(new CustomEvent("discode:agents", { detail }));
  return true;
}
