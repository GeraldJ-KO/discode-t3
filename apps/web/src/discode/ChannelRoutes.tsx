import { useGT } from "gt-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useQuietThreadShells } from "../state/entities";
import { useRoomBook } from "./roomState";
import { useAgents } from "./agentAddress";
import type { ChannelRoute } from "./workflowBundle";

type Role = ChannelRoute["assignees"][number];
interface RuleProps {
  id: EnvironmentId;
  projectId: ProjectId;
  initialRoom: string;
  service: "github" | "wrike";
  routes: readonly ChannelRoute[];
  update: (routes: readonly ChannelRoute[]) => void;
}

export function ChannelRoutes(props: RuleProps & { cwd?: string | undefined }) {
  return props.cwd
    ? <SharedRules {...props} cwd={props.cwd}/>
    : <Rules {...props} rooms={{}}/>;
}

function SharedRules(props: RuleProps & { cwd: string }) {
  const rooms = useRoomBook(props.id, props.projectId, props.cwd, props.initialRoom);
  return <>
    {rooms.problem && <p role="alert">{rooms.problem}</p>}
    <Rules {...props} rooms={rooms.ready ? rooms.book.rooms : {}}/>
    <button className="dc-subtle" disabled={rooms.pending} onClick={rooms.refresh}>Refresh channels</button>
  </>;
}

function Rules({ id, projectId, service, initialRoom, routes, update, rooms }: RuleProps & {
  rooms: ReturnType<typeof useRoomBook>["book"]["rooms"];
}) {
  const gt = useGT();
  const github = service === "github";
  const shown: readonly ChannelRoute[] = github && !routes.length
    ? [{ roomId: "", match: "", approveStart: false, rules: "", assignees: [] }] : routes;
  const [aliases] = useAgents();
  const threads = useQuietThreadShells().filter(t => t.environmentId === id && t.projectId === projectId &&
    !t.archivedAt && !t.workflowRun && !t.handoff);
  const channels = Object.entries(rooms).filter(([, data]) => !data.archived).map(([key, data]) => {
    const anchor = threads.find(t => key === "chat-" + t.id || (t.group && key === "group-" + t.group.id));
    return { key, label: data.name || anchor?.group?.name || anchor?.title || key };
  });
  const add = () => update([...routes, {
    roomId: channels.some(r => r.key === initialRoom) ? initialRoom : "",
    match: "", approveStart: true, rules: "", assignees: [],
  }]);
  return <>
    <strong>{github ? "Review teams" : "Ticket routing"}</strong>
    <small>{github
      ? "Match the exact target branch. A blank rule covers the rest. Without any rules the project default reviews every eligible PR."
      : "Use direct folder IDs to divide assignments between projects. A single blank rule claims the whole inbox. With folder filtering, tasks in multiple folders are skipped."}</small>
    {shown.map((route, index) => {
      const change = (patch: Partial<ChannelRoute>) =>
        update(shown.map((r, i) => i === index ? { ...r, ...patch } : r));
      const team = route.assignees;
      const channel = channels.find(c => c.key === route.roomId);
      const options = aliases.map(({ name, modelSelection }) => ({
        name, instanceId: modelSelection.instanceId, model: modelSelection.model, focus: "",
      }));
      const setRole = (i: number, next?: Role) => change({
        assignees: team.flatMap((a, j) => i === j ? next ? [next] : [] : [a]),
      });
      return <div key={index} className="dc-box">
        <label>{github ? gt`Review prompt` : "Rules for this team"}
          <textarea rows={github ? 5 : 3} maxLength={4000} value={route.rules}
            placeholder={github ? "Check migrations and rolling upgrades" : "Clarify missing acceptance criteria"}
            onChange={e => change({ rules: e.target.value })}/>
        </label>
        <label>{github ? "PR target branch" : "Wrike folder ID"}
          <input maxLength={200} value={route.match} placeholder={github ? "Any other branch" : "All assignments"}
            onChange={e => change({ match: e.target.value.trim() })}/>
        </label>
        <label>{github ? gt`Review channel` : "Channel"}
          <select value={route.roomId} onChange={e => change({ roomId: e.target.value })}>
            <option value="">Project only</option>
            {route.roomId && !channel && <option value={route.roomId}>Unavailable · {route.roomId}</option>}
            {channels.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        {github && <small>{gt`Review on a pull request starts a chat here immediately. With no channel selected, it uses Reviews.`}</small>}
        <label className="dc-line"><input type="checkbox" checked={route.approveStart}
          onChange={e => change({ approveStart: e.target.checked })}/>Ask before starting agents</label>
        <small>{github ? gt`The first reviewer runs the chat and checks every listed focus area.` : "First member triages, plans and builds. Others review."} Unfilled roles use the project default.</small>
        <div className="dc-line dc-wrap">
          {options.filter(o => !team.some(a => a.name.toLowerCase() === o.name.toLowerCase())).map(o =>
            <button className="dc-subtle" key={o.name} disabled={team.length >= 6}
              onClick={() => change({ assignees: [...team, o] })}>+ @{o.name} · {o.model}</button>)}
        </div>
        {!options.length && <small>Create an agent to choose its model.</small>}
        {team.map((a, i) => {
          const model = options.find(o => o.name === a.name);
          const stale = model && (model.model !== a.model || model.instanceId !== a.instanceId);
          return <div key={a.name}>
            <strong>{github || i ? "Review" : "Build"} · @{a.name}</strong>
            <small>{a.instanceId} / {a.model}{!model ? " · saved role, member unavailable" : ""}</small>
            {stale && <button className="dc-subtle" onClick={() => setRole(i, { ...model, focus: a.focus })}>
              Update to {model.instanceId} / {model.model}
            </button>}
            <label>Individual focus
              <input value={a.focus} maxLength={1000} onChange={e => setRole(i, { ...a, focus: e.target.value })}/>
            </label>
            <button className="dc-subtle" onClick={() => setRole(i)}>Remove @{a.name}</button>
          </div>;
        })}
        {!!routes.length && <button className="dc-subtle" onClick={() => update(routes.filter((_, i) => i !== index))}>Remove rule</button>}
      </div>;
    })}
    {(!github || !!routes.length) && <button className="dc-subtle" onClick={add}>Add {github ? "review team" : "ticket route"}</button>}
    {!!routes.length && <small>Saved models start new chats. Changes to agent models take effect after updating the rule and saving again.</small>}
  </>;
}
