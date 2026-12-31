import * as Effect from "effect/Effect";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { runAtomCommand } from "./state/runtime.ts";
import type { createTerminalEnvironmentAtoms } from "./state/terminal.ts";

// The custom frontend also runs against stock T3 hosts. Use an isolated, short-lived
// terminal. The program is fixed; request data never becomes part of a shell command.
const program = String.raw`
const {execFileSync} = require('node:child_process');
const request = JSON.parse(process.env.DISCODE_ACTIONS_REQUEST);
const send = data => {
  const text = Buffer.from(JSON.stringify(data)).toString('base64url');
  console.log(process.env.DISCODE_ACTIONS_ACK + text.match(/.{1,72}/g).join('\n') + '.');
};
async function main() {
  const {repository, action, id, sha, attempt, inputs} = request;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || repository.split('/').some(p => /^\.+$/.test(p))) throw 'repository';
  let token;
  try {
    token = execFileSync('gh',['auth','token','--hostname','github.com'],{
      timeout:8000,encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true
    }).trim();
  } catch {
    try {
      token = require('node:fs').readFileSync(require('node:path').join(require('node:os').homedir(),'.config','discode','github-token'),'utf8').trim();
    } catch { throw 'auth' }
  }
  if (!token) throw 'auth';
  const api = async (path, body) => {
    const response = await fetch('https://api.github.com/repos/'+repository+'/'+path,{
      method:body === undefined ? 'GET' : 'POST',
      headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body === undefined ? undefined : JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw 'auth';
      if (response.status === 403 || response.status === 404) throw 'access';
      if (response.status === 409) throw 'changed';
      if (response.status === 422) throw 'invalid';
      throw 'github';
    }
    if (body !== undefined) { await response.body?.cancel(); return true; }
    return response.json();
  };
  const onMain = r => r.head_branch === 'main' && r.head_repository?.full_name?.toLowerCase() === repository.toLowerCase();
  if (action === 'list') {
    const [runs, workflows] = await Promise.all([
      api('actions/runs?branch=main&per_page=50'),
      api('actions/workflows?per_page=100')
    ]);
    return {
      runs:runs.workflow_runs.filter(onMain).map(r => ({
        id:r.id, number:r.run_number, attempt:r.run_attempt, name:r.name || r.path,
        title:(r.display_title || '').slice(0,200), sha:r.head_sha, event:r.event,
        created:r.created_at, status:r.status, conclusion:r.conclusion
      })),
      workflows:workflows.workflows.filter(w => w.state==='active' && w.path.startsWith('.github/workflows/'))
        .map(w => ({id:w.id,name:w.name,path:w.path}))
    };
  }
  if (!Number.isSafeInteger(id) || id < 1) throw 'invalid';
  if (action === 'definition') {
    const workflow = await api('actions/workflows/'+id);
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(workflow.path)) throw 'invalid';
    const file = await api('contents/.github/workflows/'+encodeURIComponent(workflow.path.split('/').pop())+'?ref=main');
    if (file.encoding!=='base64' || file.size > 131072) throw 'invalid';
    return Buffer.from(file.content,'base64').toString('utf8');
  }
  if (action === 'dispatch') return api('actions/workflows/'+id+'/dispatches',{ref:'main',inputs});
  if (action !== 'cancel' && action !== 'rerun') throw 'invalid';
  const path = 'actions/runs/'+id;
  const run = await api(path);
  if (!onMain(run) || run.id !== id || run.head_sha !== sha || run.run_attempt !== attempt ||
      (run.status === 'completed') !== (action === 'rerun')) throw 'changed';
  return api(path+'/'+action,{});
}
main().then(value=>send({value}),error=>send({error:typeof error==='string'?error:'network'}));
`;

export type ActionsHost = {
  registry: AtomRegistry.AtomRegistry;
  terminal: ReturnType<typeof createTerminalEnvironmentAtoms>;
  canOperate: (environmentId: EnvironmentId) => boolean;
};

export async function requestActions(
  host: ActionsHost,
  environmentId: EnvironmentId,
  cwd: string,
  repository: string,
  request: object,
): Promise<unknown> {
  if (!host.canOperate(environmentId)) throw new Error("permission");
  const nonce = Hex.encode(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const threadId = ThreadId.make("actions-" + nonce);
  const terminalId = "github-actions";
  const target = { threadId, terminalId };
  const payload = JSON.stringify({ ...request, repository });
  if (payload.length > 8000) throw new Error("invalid");
  const { registry, terminal } = host;
  const options = { reportFailure: false, reportDefect: false };
  const env = {
    DISCODE_ACTIONS_SCRIPT: program,
    DISCODE_ACTIONS_REQUEST: payload,
    DISCODE_ACTIONS_ACK: "actions" + nonce,
  };
  const opened = await runAtomCommand(
    registry,
    terminal.open,
    {
      environmentId,
      input: { ...target, cwd, env, cols: 160, rows: 30 },
    },
    options,
  );
  if (opened._tag !== "Success") throw new Error("terminal");
  try {
    const pid = opened.value.pid;
    if (!pid || !host.canOperate(environmentId)) throw new Error("terminal");
    const written = await runAtomCommand(
      registry,
      terminal.write,
      {
        environmentId,
        input: {
          ...target,
          expectedPid: pid,
          data: " node -e \"require('node:vm').runInThisContext(process.env.DISCODE_ACTIONS_SCRIPT)\"\r",
        },
      },
      options,
    );
    if (written._tag !== "Success") throw new Error("terminal");
    const atom = terminal.observe({ environmentId, input: target });
    const reply = await new Promise<string>((resolve, reject) => {
      const stopTimer = Effect.runCallback(
        Effect.delay(
          Effect.sync(() => {
            stop();
            reject(new Error("timeout"));
          }),
          45000,
        ),
      );
      const scan = (state: ReturnType<typeof current>) => {
        // The observer starts with a closed placeholder until the first host snapshot.
        if (state._tag !== "Success" || state.value.version === 0) return;
        const buffer = state.value;
        const text = buffer.output.chunks
          .map((c) => c.data)
          .join("")
          .replace(/\x1b\[[0-9;?]*[a-zA-Z]|\r|\n/g, "");
        const start = text.indexOf(env.DISCODE_ACTIONS_ACK);
        const end = text.indexOf(".", start);
        if (start >= 0 && end > start) {
          stopTimer();
          stop();
          resolve(text.slice(start + env.DISCODE_ACTIONS_ACK.length, end));
        } else if (
          (buffer.pid && buffer.pid !== pid) ||
          ["closed", "error", "exited"].includes(buffer.status)
        ) {
          stopTimer();
          stop();
          reject(new Error("terminal"));
        }
      };
      function current() {
        return registry.get(atom);
      }
      const stop = registry.subscribe(atom, scan);
      scan(current());
    });
    const decoded: unknown = JSON.parse(Result.getOrThrow(Base64Url.decodeString(reply)));
    if (!decoded || typeof decoded !== "object") throw new Error("terminal");
    if ("error" in decoded && typeof decoded.error === "string") throw new Error(decoded.error);
    if ("value" in decoded) return decoded.value;
    throw new Error("terminal");
  } finally {
    await runAtomCommand(
      registry,
      terminal.close,
      { environmentId, input: { ...target, deleteHistory: true } },
      options,
    );
  }
}
