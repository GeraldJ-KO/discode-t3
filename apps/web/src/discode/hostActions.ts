import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRef, useState } from "react";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { useEnvironmentScope } from "../state/session";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { terminalEnvironment } from "../state/terminal";
import { randomUUID } from "../lib/utils";
import { useEnvironments } from "../state/environments";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useQuietThreadShell } from "../state/entities";
import { useTerminalTarget } from "./TerminalTarget";
import { useAtomCommand } from "../state/use-atom-command";
import { serverEnvironment } from "../state/server";

export type Credential = "github-token" | "github-hook-secret" | "wrike-token";
export const jobTypes = [
  "discode-github-list",
  "discode-wrike-list",
  "discode-workplan",
  "discode-github-sync",
  "discode-wrike-sync",
  "discode-wrike-create",
  "discode-wrike-update",
  "discode-wrike-link",
] as const;
export type JobName = (typeof jobTypes)[number];

// No user input or credential goes into shell syntax. A fresh terminal runs
// fixed Node code. Only the child process has the random acknowledgment token.
const node = (lines: string[]) =>
  'node -e "const p=JSON.parse(Array.from({length:Number(process.env.DISCODE_PARTS)},' +
  "(_,i)=>process.env['DISCODE_REQUEST_'+i]).join(''));let result=0;try{" +
  lines.join(";") +
  ';console.log(p.ack+result+String.fromCharCode(46))}catch(e){console.log(p.ack+String.fromCharCode(45,46));process.exitCode=1}"';
const fs = "const f=require('node:fs'),path=require('node:path')";
const ensure = [
  "f.mkdirSync(d,{recursive:true,mode:448})",
  "if(f.lstatSync(d).isSymbolicLink())throw Error('Refusing a linked directory')",
];
const launch = node([
  fs,
  "const cp=require('node:child_process')",
  "const args=['workflow','start',p.name,'--base-dir',p.home,'--key',p.key,'--json','--input',JSON.stringify(p.input)]",
  "const opt={encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:90000}",
  "let raw",
  // Windows PowerShell passes JSON to the desktop batch launcher using legacy argument quoting.
  "if(process.platform==='win32'){" +
    "const read=name=>'([Environment]::GetEnvironmentVariable('+String.fromCharCode(39)+name+String.fromCharCode(39)+'))';" +
    "const cli=path.join(p.home,'bin','t3.cmd');" +
    "const desktop=p.name.startsWith('discode-github-')&&f.existsSync(cli);" +
    "const q=String.fromCharCode(34);" +
    "const input=desktop?args.at(-1).replaceAll(q,String.fromCharCode(92)+q):args.at(-1);" +
    "const cmd='& '+(desktop?read('DISCODE_CLI'):'t3')+' workflow start '+p.name+' --base-dir '+read('DISCODE_HOME')+' --key '+p.key+' --json --input '+read('DISCODE_INPUT');" +
    "raw=cp.execFileSync(desktop?'powershell.exe':'pwsh.exe',['-NoProfile','-NonInteractive','-Command',cmd]," +
    "{...opt,env:{...process.env,DISCODE_HOME:p.home,DISCODE_CLI:cli,DISCODE_INPUT:input}})" +
    "}else raw=cp.execFileSync('t3',args,opt)",
  "const run=JSON.parse(raw.trim()).run",
  "if(run.workflow===p.name&&typeof run.runId==='string'&&/^[a-zA-Z0-9_:-]+$/.test(run.runId)){result=run.runId}else throw Error('Unexpected run')",
  // Durable even when the client closes before the CLI returns. The requested
  // key is idempotent on T3. A retry can repair a missing receipt.
  "if(p.receipts){" +
    "const d=path.join(p.receipts,'.discode-receipts');" +
    ensure.join(";") +
    ";" +
    "const out=path.join(d,p.key+'.json'),record=JSON.stringify({runId:result,workflow:p.name});" +
    "try{f.writeFileSync(out,record,{mode:384,flag:'wx'})}catch(e){" +
    "if(e.code==='EEXIST'&&f.lstatSync(out).isFile()&&f.readFileSync(out,'utf8')===record){}else throw e}}",
  "console.log('Workflow started',result)",
]);

const credentials = [
  fs,
  "const d=path.join(require('node:os').homedir(),'.config','discode')",
  ...ensure,
];
const saveKey = node([
  ...credentials,
  "const out=path.join(d,p.name),tmp=out+'.'+require('node:crypto').randomUUID()",
  "try{f.writeFileSync(tmp,f.readFileSync(p.file),{mode:384,flag:'wx'});f.renameSync(tmp,out)}finally{f.rmSync(tmp,{force:true});f.rmSync(p.file,{force:true})}",
  "console.log('Credential saved',p.name)",
]);
const removeKey = node([
  ...credentials,
  "f.unlinkSync(path.join(d,p.name))",
  "console.log('Credential removed',p.name)",
]);
const helper = node([
  fs,
  "const d=path.join(p.home,'discode-tools')",
  ...ensure,
  "const out=path.join(d,'settle.mjs')",
  "const body=Array.from({length:p.parts},(_,i)=>process.env['DISCODE_TOOL_'+i]).join('')",
  "if(require('node:crypto').createHash('sha256').update(body).digest('hex')===p.digest){}else throw Error('Incomplete helper')",
  "f.writeFileSync(out,body,{mode:384,flag:'wx'})",
  "console.log('Installed helper',out)",
]);
const preview = node([
  fs,
  "const tool=path.join(p.home,'discode-tools','settle.mjs')",
  "require('node:child_process').execFileSync(process.execPath,[tool,'--preview-project',...p.args]," +
    "{stdio:'inherit',cwd:p.projectRoot,env:{...process.env,T3CODE_PROJECT_ROOT:p.projectRoot}})",
]);

function completion(
  ref: ScopedThreadRef,
  terminalId: string,
  pid: number,
  ack: string,
  timeout: number,
) {
  const atom = terminalEnvironment.observe({
    environmentId: ref.environmentId,
    input: { threadId: ref.threadId, terminalId },
  });
  return new Promise<string>((resolve, reject) => {
    let stop = () => {};
    const finish = (value?: string) => {
      clearTimeout(timer);
      stop();
      if (value && value !== "-") resolve(value);
      else
        reject(
          new Error(
            value
              ? "The host command failed. Inspect its terminal before retrying."
              : "No confirmation from the host. Check the terminal and Jobs before retrying with the same key.",
          ),
        );
    };
    const timer = setTimeout(finish, timeout);
    const scan = (state: ReturnType<typeof current>) => {
      if (state._tag !== "Success" || state.value.version === 0) return;
      const buffer = state.value;
      const text = buffer.output.chunks
        .slice(-32)
        .map((c) => c.data)
        .join("")
        .replace(/\x1b\[[0-9;?]*[a-zA-Z]|\r|\n/g, "");
      const match = new RegExp(ack + "([a-zA-Z0-9_:-]+)\\.").exec(text);
      if (match) finish(match[1]);
      else if (
        (buffer.pid && buffer.pid !== pid) ||
        ["closed", "error", "exited"].includes(buffer.status)
      )
        finish();
    };
    function current() {
      return appAtomRegistry.get(atom);
    }
    stop = appAtomRegistry.subscribe(atom, scan);
    scan(current());
  });
}

export function useHostActions(
  id: EnvironmentId,
  projectId?: ProjectId,
  fallback?: ScopedThreadRef,
) {
  const { environments } = useEnvironments();
  const selected = useTerminalTarget(id, projectId);
  const selectedThread = useQuietThreadShell(selected);
  const ref =
    fallback &&
    (selectedThread?.projectId !== projectId ||
      selectedThread?.archivedAt ||
      selectedThread?.workflowRun ||
      selectedThread?.handoff)
      ? fallback
      : selected;
  const current = useQuietThreadShell(ref);
  const host = environments.find((item) => item.environmentId === id);
  const config = host?.serverConfig?.keybindingsConfigPath ?? "";
  const home = /[\\/]userdata[\\/]keybindings\.json$/i.test(config)
    ? config.replace(/[\\/]userdata[\\/]keybindings\.json$/i, "")
    : "";
  const allowed = useEnvironmentScope(id, AuthTerminalOperateScope);
  const open = useAtomCommand(terminalEnvironment.open, {
    reportFailure: false,
    reportDefect: false,
  });
  const write = useAtomCommand(terminalEnvironment.write, {
    reportFailure: false,
    reportDefect: false,
  });
  const store = useAtomCommand(serverEnvironment.storePastedSecret, {
    reportFailure: false,
    reportDefect: false,
  });
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const disabled =
    !ref || !current || current.archivedAt || current.workflowRun || current.handoff
      ? "Choose a saved working chat on this machine to launch a new terminal."
      : projectId && current.projectId !== projectId
        ? "Choose a command terminal in the selected project."
        : !allowed
          ? "Terminal permission is required."
          : !home
            ? "This machine did not report a standard T3 home."
            : "";
  const run = async (
    command: string,
    request: object,
    token?: string,
    parts: string[] = [],
    onStarted?: (runId: string) => void,
  ) => {
    if (!ref || disabled || lock.current) return false;
    lock.current = true;
    setBusy(true);
    report("Waiting for confirmation from the host…");
    try {
      let file: string | undefined;
      if (token) {
        const result = await store({
          environmentId: id,
          input: { threadId: ref.threadId, value: token },
        });
        if (result._tag !== "Success")
          throw new Error("The host could not store a private credential.");
        file = result.value.file;
      }
      const terminalId = "discode-" + randomUUID();
      const ack = "dc" + randomUUID().replaceAll("-", "");
      const payload = JSON.stringify({ ...request, home, file, ack });
      // A 4,000-character brief can exceed one terminal environment value
      // after JSON escaping. Split on code points to preserve surrogate pairs.
      const segments = payload.match(/[\s\S]{1,4000}/gu) ?? [];
      if (segments.length + parts.length >= 128)
        throw new Error("Reduce the length of the request.");
      const threadId = ref.threadId;
      const env: Record<string, string> = { DISCODE_PARTS: String(segments.length) };
      segments.forEach((part, i) => {
        env["DISCODE_REQUEST_" + i] = part;
      });
      parts.forEach((part, i) => {
        env["DISCODE_TOOL_" + i] = part;
      });
      const opened = await open({
        environmentId: id,
        input: { threadId, terminalId, cwd: home, env },
      });
      if (opened._tag !== "Success" || !opened.value.pid)
        throw new Error("Could not open a dedicated terminal.");
      const pid = opened.value.pid;
      const result = await write({
        environmentId: id,
        input: {
          threadId,
          terminalId,
          expectedPid: pid,
          data: " " + command + "\r",
        },
      });
      useTerminalUiStateStore.getState().newTerminal(ref, terminalId);
      if (result._tag !== "Success")
        throw new Error("Check the terminal before retrying. Delivery is uncertain.");
      const value = await completion(
        ref,
        terminalId,
        pid,
        ack,
        command === preview ? 600_000 : 105_000,
      );
      if (command === launch) onStarted?.(value);
      report(
        command === launch
          ? "Host confirmed run " + value
          : "Completed on " + host?.label + ". See the terminal for details.",
      );
      return true;
    } catch (error) {
      report(
        token
          ? "Credential installation was not confirmed. Check the host before retrying."
          : error instanceof Error
            ? error.message
            : "Could not launch this command.",
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return {
    message,
    busy,
    disabled,
    hostName: host?.label,
    thread: current?.title,
    home,
    start: (
      name: JobName,
      input: object,
      key: string,
      suffix = "",
      onStarted?: (runId: string) => void,
      receiptRoot?: string,
    ) => {
      if (
        (suffix && !/^--[a-f0-9]+$/.test(suffix)) ||
        !jobTypes.includes(name) ||
        !/^[a-z0-9-]{1,100}$/i.test(key)
      )
        return Promise.resolve(false);
      return run(
        launch,
        { name: name + suffix, input, key, receipts: receiptRoot },
        undefined,
        [],
        onStarted,
      );
    },
    previewCleanup: (projectRoot: string, args: string[]) =>
      args.includes("--apply") ? Promise.resolve(false) : run(preview, { projectRoot, args }),
    installCleanup: async (source: string) => {
      const parts = source.match(/[\s\S]{1,4000}/gu) ?? [];
      if (!parts.length || !crypto.subtle) {
        report("Use the desktop app or a secure browser to install this helper.");
        return false;
      }
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
      const digest = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join(
        "",
      );
      return run(helper, { digest, parts: parts.length }, undefined, parts);
    },
    credential: (name: Credential, token?: string) =>
      run(token ? saveKey : removeKey, { name }, token),
  };
}
