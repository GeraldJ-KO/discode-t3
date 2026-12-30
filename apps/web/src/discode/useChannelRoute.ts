import { useNavigate } from "@tanstack/react-router";
import { channelGroupId, type ChannelThread, type RoomData } from "@t3tools/client-runtime/discode";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { readEnvironmentThreadGroupsEnabled } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import { closeChannel, rememberChannel, selectChat, type ChannelTarget } from "./directory";

export function useChannelRoute(
  target: ChannelTarget,
  title: string,
  room: RoomData,
  rows: ChannelThread[],
  ready: boolean,
  registered: boolean,
  save: (room: RoomData) => Promise<boolean>,
) {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useNewThreadHandler();
  const { shownTarget } = useShownThreadRouteTarget();
  const { ref, roomId = "" } = target;
  const { environmentId, projectId } = ref;
  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draft = useComposerDraftStore((s) => (draftId ? s.getDraftSession(draftId) : null));
  const redirect = useComposerDraftStore((s) =>
    draftId ? s.getPromotedDraftRedirect(draftId) : null,
  );
  const route = shownTarget?.kind === "server" ? shownTarget.threadRef : draft || redirect;
  const current = route?.environmentId === environmentId ? route.threadId : null;
  const [bound, bind] = useState<{ target: ChannelTarget; id: ThreadId } | null>(null);
  const arrived = useRef<ChannelTarget | null>(null);
  const opening = useRef<ChannelTarget | null>(null);
  const enter = useEffectEvent(async () => {
    if (opening.current === target || !roomId || !ready) return;
    opening.current = target;
    try {
      const group = {
        id: channelGroupId(roomId),
        name:
          title
            .replace(/[\p{Cc}]/gu, " ")
            .slice(0, 80)
            .trim() || roomId,
      };
      const requested = target.chatId;
      const selected = requested
        ? (rows.find((row) => row.legacy?.id === requested)?.thread.id ?? ThreadId.make(requested))
        : rows.find((row) => !row.settled)?.thread.id;
      if (!target.draft && selected) {
        const id = selected;
        if (id !== current)
          await navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(scopeThreadRef(environmentId, id)),
          });
        if (opening.current === target) bind({ target, id });
        return;
      }
      if (room.archived) return;
      const stored = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey).find(
        ([, s]) =>
          !s.promotedTo &&
          s.environmentId === environmentId &&
          s.projectId === projectId &&
          s.group?.id === group.id &&
          (!target.chatId || s.threadId === target.chatId),
      );
      let id: ThreadId;
      if (stored && (!target.draft || target.chatId)) {
        id = stored[1].threadId;
        await navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(stored[0]) } });
      } else {
        const result = await create(ref, { group, environmentSelection: "manual" });
        if (!result) throw Error();
        id = result.threadId;
      }
      if (opening.current !== target) return;
      // Older hosts drop the group at send time. Record the draft's reserved thread ID there.
      const link = !readEnvironmentThreadGroupsEnabled(environmentId) && !room.linked?.includes(id);
      if (link || !registered) {
        if (!(await save(link ? { ...room, linked: [...(room.linked ?? []), id] } : room)))
          throw Error();
      }
      if (opening.current === target) bind({ target, id });
    } catch {
      if (opening.current !== target) return;
      toastManager.add({
        type: "error",
        title: gt`Could not open the draft. Check its environment.`,
      });
      closeChannel();
    }
  });
  useEffect(() => {
    void enter();
  }, [target, ready]);
  const follow = useEffectEvent(() => {
    if (!bound || bound.target !== target) return;
    if (bound.id === current) {
      arrived.current = target;
      rememberChannel(ref, roomId, current);
    } else if (arrived.current !== target) return;
    else if (current && rows.some((row) => row.thread.id === current)) {
      selectChat(target, current);
    } else closeChannel();
  });
  useEffect(() => {
    follow();
  }, [bound, target, current]);
  return bound?.target === target && bound.id === current ? current : null;
}
