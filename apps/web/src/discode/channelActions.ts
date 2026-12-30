import { scopeProjectRef, scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadRuntimeCanArchive, type EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  settlePromise,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, type MouseEvent } from "react";

import { registerAdvanceToNextThread } from "../advanceToNextThread";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import { resolveAdjacentThreadId, shouldNavigateAfterThreadPark, threadShortcutContext } from "../components/Sidebar.logic";
import { ungrouped, useSetThreadGroups } from "../components/ThreadGroupDialog";
import { canMarkLatestRunUnread } from "../components/threadActionMenu.logic";
import { toastManager } from "../components/ui/toast";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { useThreadActions } from "../hooks/useThreadActions";
import { resolveThreadOpenRoute } from "../lib/sideChatPane";
import { readLocalApi } from "../localApi";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { registerSettleAndAdvance, registerSnoozeAndAdvance } from "../settleAndAdvance";
import {
  blockConfirmationShortcut,
  isInsideKeybindingCapture,
  registerCommands,
  type CommandHandlers,
} from "../shortcuts/dispatcher";
import { readEnvironmentThreadGroupsEnabled, readThreadShell } from "../state/entities";
import { usePagePanelRef } from "../state/pagePanel";
import { readEnvironmentScope } from "../state/session";
import { threadTriagePermitted } from "../state/use-orchestration-command";
import { useMoveChatDialog } from "./navigation/MoveChatDialog";

export type Channel = EnvironmentThreadShell;

export function channelRef(channel: Channel) {
  return scopeThreadRef(channel.environmentId, channel.id);
}

export function channelKey(channel: Channel) {
  return scopedThreadKey(channelRef(channel));
}

export async function chooseAction(event: MouseEvent | null, items: ContextMenuItem[]) {
  event?.preventDefault();
  const api = readLocalApi();
  if (!api) return null;
  if (!event) {
    const result = await settlePromise(() => api.contextMenu.show(items));
    return result._tag === "Success" ? result.value : null;
  }
  const rect = event.currentTarget.getBoundingClientRect();
  const position = event.type === "click"
    ? { x: rect.left, y: rect.bottom }
    : { x: event.clientX, y: event.clientY };
  const source = contextMenuSourceOf(event);
  const result = await settlePromise(() => api.contextMenu.show(items, position, source));
  return result._tag === "Success" ? result.value : null;
}

export function useChannelShortcuts(
  route: ScopedThreadRef | null,
  activeKey: string | null,
  rows: ReadonlyMap<string, () => void>,
) {
  const panel = usePagePanelRef();
  const context = useStableCallback(() => threadShortcutContext(route ?? panel));
  const jump = useStableCallback((event: KeyboardEvent, target: number | "previous" | "next") => {
    const keys = [...rows.keys()];
    const key = typeof target === "number"
      ? keys[target]
      : resolveAdjacentThreadId({ threadIds: keys, currentThreadId: activeKey, direction: target });
    const activate = key && rows.get(key);
    if (!activate || blockConfirmationShortcut(event)) return false;
    event.preventDefault();
    event.stopPropagation();
    activate();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register the current sidebar order with the application shortcut dispatcher
  useEffect(() => {
    const when = (event: KeyboardEvent) =>
      !event.repeat && !isCommandPaletteOpen() && !isModelPickerOpen() &&
      !isInsideKeybindingCapture(event.target);
    const numbered: CommandHandlers = {};
    THREAD_JUMP_KEYBINDING_COMMANDS.forEach((command, index) => {
      numbered[command] = (event) => jump(event, index);
    });
    const stopJumps = registerCommands(numbered, { context, when });
    const stopTraversal = registerCommands({
      "thread.previous": (event) => jump(event, "previous"),
      "thread.next": (event) => jump(event, "next"),
    }, { capture: true, context, when });
    return () => {
      stopTraversal();
      stopJumps();
    };
  }, [context, jump]);
}

export function useChannelActions(
  activeKey: string | null,
  openChannels: readonly Channel[],
  navigate: (ref: ScopedThreadRef) => void,
) {
  const router = useRouter();
  const { menu, moveDialog, actions, succeeded } = useChatMenu();
  const start = useNewThreadHandler();

  // Snapshot the ordering before an optimistic send, settle or snooze changes it.
  const planAdvance = useStableCallback((ref: ScopedThreadRef, wrap = false) => {
    const key = scopedThreadKey(ref);
    const index = openChannels.findIndex((item) => channelKey(item) === key);
    if (key !== activeKey || index < 0) return () => {};
    const candidates = openChannels.slice(index + 1);
    if (wrap) candidates.push(...openChannels.slice(0, index));
    const location = router.state.location.href;
    return () => {
      if (router.state.location.href !== location) return;
      const now = new Date().toISOString();
      for (const item of candidates) {
        const current = readThreadShell(channelRef(item));
        if (current && !current.archivedAt && current.settledOverride !== "settled" &&
            !effectiveSnoozed(current, { now })) {
          navigate(channelRef(current));
          return;
        }
      }
      const previous = readThreadShell(ref);
      if (previous) {
        void start(scopeProjectRef(ref.environmentId, previous.projectId));
      }
    };
  });
  const park = useStableCallback(async (ref: ScopedThreadRef, snoozedUntil?: string) => {
    const advance = planAdvance(ref, true);
    const result = snoozedUntil
      ? await actions.snoozeThread(ref, snoozedUntil)
      : await actions.settleThread(ref);
    if (succeeded(result) && shouldNavigateAfterThreadPark({
      threadKey: scopedThreadKey(ref),
      currentThreadKey: activeKey,
      action: snoozedUntil ? "snooze" : "settle",
      now: new Date().toISOString(),
      thread: readThreadShell(ref),
    })) advance();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the composer and palette ask the mounted sidebar which thread follows
  useEffect(() => {
    const stopAdvance = registerAdvanceToNextThread(planAdvance);
    const stopSettle = registerSettleAndAdvance((ref) => void park(ref));
    const stopSnooze = registerSnoozeAndAdvance((ref, choice) => void park(ref, choice.snoozedUntil));
    return () => {
      stopAdvance();
      stopSettle();
      stopSnooze();
    };
  }, [park, planAdvance]);

  const showMenu = useStableCallback((event: MouseEvent, thread: Channel) =>
    menu(event, thread, { navigate, settle: () => park(channelRef(thread)) }),
  );
  return { menu: showMenu, moveDialog };
}

interface ChatMenuOptions {
  navigate: (ref: ScopedThreadRef) => void;
  settled?: boolean;
  settle: () => void;
  reopen?: () => void;
  disableTriage?: boolean;
}

export function useChatMenu() {
  const gt = useGT();
  const messages = useMessages();
  const actions = useThreadActions();
  const setGroups = useSetThreadGroups();
  const { moveChat, moveDialog } = useMoveChatDialog();
  const confirmArchive = useClientSettings((s) => s.confirmThreadArchive);
  const succeeded = (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Thread action failed`,
        description: atomCommandFailureMessage(result, messages),
      });
    }
    return false;
  };
  const menu = useStableCallback(async (event: MouseEvent, thread: Channel, options: ChatMenuOptions) => {
    const { navigate, settled = thread.settledOverride === "settled" } = options;
    const { environmentId } = thread;
    const ref = channelRef(thread);
    if (thread.lineage.sideChat) {
      const where = await chooseAction(event, [
        { id: "panel", label: gt`Open beside parent` },
        { id: "main", label: gt`Open in main chat` },
      ]);
      if (where === "main") navigate(ref);
      if (where === "panel") navigate(resolveThreadOpenRoute(ref, thread, false));
      return;
    }
    const canEdit = readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
    const canTriage = threadTriagePermitted(environmentId);
    const items: ContextMenuItem[] = [{ id: "open", label: gt`Open thread` }];
    if (canTriage) {
      if (effectiveSnoozed(thread, { now: new Date().toISOString() })) {
        items.push({ id: "wake", label: gt`Wake up` });
      }
      items.push({
        id: settled ? "reopen" : "settle",
        label: settled ? gt`Reopen` : gt`Settle`,
        disabled: !!options.disableTriage,
      });
    }
    if (canEdit) {
      items.push(thread.pinnedAt
        ? { id: "unpin", label: gt`Unpin` }
        : { id: "pin", label: gt`Pin` });
      if (canMarkLatestRunUnread(thread.latestRun, thread.source)) {
        items.push({ id: "unread", label: gt`Mark unread` });
      }
      if (readEnvironmentThreadGroupsEnabled(environmentId)) {
        items.push({
          id: "move",
          label: thread.group ? gt`Move to folder…` : gt`Add to folder…`,
          separatorBefore: true,
        });
        if (thread.group) items.push({ id: "remove", label: gt`Remove from folder` });
      }
      items.push({
        id: "archive",
        label: gt`Archive`,
        disabled: !threadRuntimeCanArchive(thread.runtime),
        separatorBefore: true,
      });
    }
    switch (await chooseAction(event, items)) {
      case "open": return navigate(ref);
      case "settle": return options.settle();
      case "reopen": return options.reopen ? options.reopen() : succeeded(await actions.unsettleThread(ref));
      case "wake": return succeeded(await actions.unsnoozeThread(ref));
      case "pin": return succeeded(await actions.pinThread(ref));
      case "unpin": return succeeded(await actions.confirmAndUnpinThread(ref));
      case "unread": return actions.markThreadUnread(ref);
      case "move": return moveChat(thread);
      case "remove": return void setGroups(ungrouped([thread]));
      case "archive": {
        const api = readLocalApi();
        if (confirmArchive) {
          if (!api) return;
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(gt`Archive thread "${{ title: thread.title }}"?`),
          );
          if (confirmed._tag !== "Success" || !confirmed.value) return;
        }
        return succeeded(await actions.archiveThread(ref));
      }
    }
  });
  return { menu, moveDialog, actions, succeeded };
}
