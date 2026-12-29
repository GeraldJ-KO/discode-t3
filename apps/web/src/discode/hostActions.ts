import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useRef, useState } from "react";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { useEnvironmentScope } from "../state/session";
import { terminalEnvironment } from "../state/terminal";
import { randomUUID } from "../lib/utils";
import { useEnvironments } from "../state/environments";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useQuietThreadShell } from "../state/entities";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useAtomCommand } from "../state/use-atom-command";
import { serverEnvironment } from "../state/server";

export type Credential = "github-token" | "github-hook-secret" | "wrike-token";
export const jobTypes = [
  "discode-github-list", "discode-wrike-list",
  "discode-workplan", "discode-github-sync", "discode-wrike-sync",
  "discode-wrike-create", "discode-wrike-update", "discode-wrike-link",
] as const;
export type JobName = typeof jobTypes[number];

// Use the selected server's CLI through an explicitly requested, fresh, visible
// terminal. Never type into a user's existing PTY. Only fixed commands reach
// the shell. User text travels as data in a process environment variable.
const node = (lines: string[]) => 'node -e "' + lines.join(";") + '"';
const readRequest = "const p=JSON.parse(process.env.DISCODE_REQUEST)";
const launch = node([
  readRequest,
  "const cp=require('node:child_process')",
  "const args=['workflow','start',p.name,'--base-dir',p.home,'--key',p.key,'--input',JSON.stringify(p.input)]",
  "if(process.platform==='win32'){" +
    "const read=name=>'([Environment]::GetEnvironmentVariable('+String.fromCharCode(39)+name+String.fromCharCode(39)+'))';" +
    "const cmd='& t3 workflow start '+p.name+' --base-dir '+read('DISCODE_HOME')+' --key '+p.key+' --input '+read('DISCODE_INPUT');" +
    "cp.execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',cmd]," +
      "{stdio:'inherit',env:{...process.env,DISCODE_HOME:p.home,DISCODE_INPUT:args.at(-1)}})" +
    "}else cp.execFileSync('t3',args,{stdio:'inherit'})",
]);

const fs = "const f=require('node:fs'),path=require('node:path')";
const ensure = [
  "f.mkdirSync(d,{recursive:true,mode:448})",
  "if(f.lstatSync(d).isSymbolicLink())throw Error('Refusing a linked directory')",
];
const credentials = [readRequest, fs, "const d=path.join(require('node:os').homedir(),'.config','discode')", ...ensure];
// Only the path of a temporary file enters the terminal environment. The value
// travels separately through T3's private pasted-secret handler.
const saveKey = node([...credentials,
  "const out=path.join(d,p.name),tmp=out+'.'+require('node:crypto').randomUUID()",
  "f.writeFileSync(tmp,f.readFileSync(p.file),{mode:384,flag:'wx'})",
  "f.renameSync(tmp,out)", "f.unlinkSync(p.file)", "console.log('Credential saved',p.name)",
]);
const removeKey = node([...credentials, "f.unlinkSync(path.join(d,p.name))", "console.log('Credential removed',p.name)"]);
const helper = node([readRequest, fs,
  "const d=path.join(p.home,'discode-tools')", ...ensure,
  "const out=path.join(d,'settle.mjs')",
  "const body=Array.from({length:p.parts},(_,i)=>process.env['DISCODE_TOOL_'+i]).join('')",
  "if(require('node:crypto').createHash('sha256').update(body).digest('hex')===p.digest){}else throw Error('Incomplete helper')",
  "f.writeFileSync(out,body,{mode:384,flag:'wx'})",
  "console.log('Installed helper',out)",
]);

export function useHostActions(id: EnvironmentId) {
  const { environments } = useEnvironments();
  const { shownTarget } = useShownThreadRouteTarget();
  const ref: ScopedThreadRef | null = shownTarget?.kind === "server" && shownTarget.threadRef.environmentId === id
    ? shownTarget.threadRef : null;
  const current = useQuietThreadShell(ref);
  const host = environments.find(item => item.environmentId === id);
  const config = host?.serverConfig?.keybindingsConfigPath ?? "";
  const home = /[\\/]userdata[\\/]keybindings\.json$/i.test(config)
    ? config.replace(/[\\/]userdata[\\/]keybindings\.json$/i, "") : "";
  const allowed = useEnvironmentScope(id, AuthTerminalOperateScope);
  const open = useAtomCommand(terminalEnvironment.open, { reportFailure: false, reportDefect: false });
  const write = useAtomCommand(terminalEnvironment.write, { reportFailure: false, reportDefect: false });
  const store = useAtomCommand(serverEnvironment.storePastedSecret, { reportFailure: false, reportDefect: false });
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const disabled = !ref || !current || current.archivedAt
    ? "Open a saved chat on this machine to launch a new terminal."
    : !allowed ? "Terminal permission is required."
    : !home ? "This machine did not report a standard T3 home." : "";
  const run = async (command: string, request: object, token?: string, parts: string[] = []) => {
    if (!ref || disabled || lock.current) return false;
    lock.current = true;
    setBusy(true);
    report("");
    try {
      let file: string | undefined;
      if (token) {
        const result = await store({ environmentId: id, input: { threadId: ref.threadId, value: token } });
        if (result._tag !== "Success") throw new Error("The host could not store a private credential.");
        file = result.value.file;
      }
      const terminalId = "discode-" + randomUUID();
      const payload = JSON.stringify({ ...request, home, file });
      if (payload.length > 8192) throw new Error("Reduce the length of the request.");
      const threadId = ref.threadId;
      const env: Record<string, string> = { DISCODE_REQUEST: payload };
      parts.forEach((part, i) => { env["DISCODE_TOOL_" + i] = part; });
      // Capture both IDs across awaits. Switching the visible chat must never
      // redirect the command or the credential to a different host.
      const opened = await open({ environmentId: id, input: { threadId, terminalId, cwd: home, env } });
      if (opened._tag !== "Success" || !opened.value.pid) throw new Error("Could not open a dedicated terminal.");
      useTerminalUiStateStore.getState().newTerminal(ref, terminalId);
      const result = await write({ environmentId: id, input: {
        threadId, terminalId, expectedPid: opened.value.pid, data: " " + command + "\r",
      } });
      if (result._tag !== "Success") throw new Error("Check the terminal before retrying. Delivery is uncertain.");
      report("Command sent. Check the new terminal for the result.");
      return true;
    } catch (error) {
      report(token ? "Credential installation was not confirmed. Check the host before retrying." : error instanceof Error ? error.message : "Could not launch this command.");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return {
    message, busy, disabled, hostName: host?.label, thread: current?.title, home,
    start: (name: JobName, input: object, key: string, suffix = "") => {
      if ((suffix && !/^--[a-f0-9]+$/.test(suffix)) || !jobTypes.includes(name) || !/^[a-z0-9-]{1,100}$/i.test(key)) return Promise.resolve(false);
      return run(launch, { name: name + suffix, input, key });
    },
    installCleanup: async (source: string) => {
      const parts = source.match(/[\s\S]{1,6000}/g) ?? [];
      if (!parts.length || !crypto.subtle) {
        report("Use the desktop app or a secure browser to install this helper.");
        return false;
      }
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
      const digest = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
      return run(helper, { digest, parts: parts.length }, undefined, parts);
    },
    credential: (name: Credential, token?: string) =>
      run(token ? saveKey : removeKey, { name }, token),
  };
}
