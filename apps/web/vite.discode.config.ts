import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig, type Plugin } from "vite-plus";
import upstream from "./vite.config";

// Only two imports are added to the compiled client. Discode imports the original directly for its
// switch-back action, and keeps the desktop bridge, route outlet and message dispatch.
function discodeNavigation(): Plugin {
  let installed = false;
  let addressing = false;
  return {
    name: "discode:project-navigation",
    enforce: "pre",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html
          .replace(/<title>[^<]*<\/title>/, "<title>Discode</title>")
          .replaceAll("/apple-touch-icon.png", "/discode.svg")
          .replace('href="/favicon.ico" sizes="48x48"', 'href="/discode.svg" type="image/svg+xml"')
          .replace('alt="T3 Code"', 'alt="Discode"')
          .replace('href="/manifest.webmanifest"', 'href="/discode.webmanifest"');
      },
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "discode.svg",
        source: readFileSync(new URL("./src/discode/mark.svg", import.meta.url)),
      });
      this.emitFile({
        type: "asset",
        fileName: "discode.webmanifest",
        source: JSON.stringify({
          name: "Discode",
          short_name: "Discode",
          display: "standalone",
          start_url: "/",
          icons: [{ src: "/discode.svg", sizes: "any", type: "image/svg+xml" }],
        }),
      });
    },
    transform(source, id) {
      if (id.replaceAll("\\", "/").endsWith("/src/branding.ts")) {
        // The desktop shell provides its own host name. Brand standalone web windows here.
        return { code: source.replace('?? "T3 Code"', '?? "Discode"'), map: null };
      }
      if (id.replaceAll("\\", "/").endsWith("/src/components/chat/useComposerSend.ts")) {
        const boundary = "const onSendWithRouting = async (...args: Parameters<typeof onSend>) => {";
        if (source.split(boundary).length !== 2) {
          this.error("Review the composer send boundary before upgrading Discode.");
        }
        addressing = true;
        const check = `
          if (!args[3] && !args[4] && !queuedRunEdit.isEditing && !activePendingUserInput &&
              pendingApprovals.length === 0 && !sendInFlightRef.current &&
              previewDiscodeAddress(promptRef.current, composerDraftTarget, () =>
                draftHasNonPromptContent(composerDraftTarget) ||
                countPreparingComposerImages(composerTargetKey(composerDraftTarget)) > 0)) {
            args[0]?.preventDefault();
            return;
          }`;
        return {
          code: 'import { previewAddress as previewDiscodeAddress } from "../../discode/agentAddress";\n'
            + source.replace(boundary, boundary + check),
          map: null,
        };
      }
      if (!id.replaceAll("\\", "/").endsWith("/src/components/AppSidebarLayout.tsx")) return;
      const boundary = /^import ThreadSidebar from ["']\.\/Sidebar["'];?\r?$/gm;
      if (source.match(boundary)?.length !== 1 || source.split("{children}").length !== 2) {
        this.error("T3 changed the sidebar import. Review AppSidebarLayout before upgrading Discode.");
      }
      installed = true;
      return { code: source.replace(boundary, 'import ThreadSidebar, { DiscodeWorkspace } from "../discode/Shell";')
        .replace("{children}", "<DiscodeWorkspace>{children}</DiscodeWorkspace>"), map: null };
    },
    buildEnd(error) {
      if (!error && (!installed || !addressing)) this.error("Discode could not attach its sidebar and mention handler. Review the T3 layout and composer.");
    },
  };
}

export default defineConfig(async (env) => {
  const base = await (typeof upstream === "function" ? upstream(env) : upstream);
  const define: Record<string, unknown> = { ...base.define };
  // A custom desktop frontend inherits the installed app's account. A standalone web
  // deployment can opt into the public production identifiers from this checkout.
  const connect = {
    VITE_CLERK_PUBLISHABLE_KEY: "T3CODE_CLERK_PUBLISHABLE_KEY",
    VITE_CLERK_JWT_TEMPLATE: "T3CODE_CLERK_JWT_TEMPLATE",
    VITE_CLERK_CLI_OAUTH_CLIENT_ID: "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
    VITE_T3CODE_RELAY_URL: "T3CODE_RELAY_URL",
  };
  const configured = (name: string) => {
    const value = define["import.meta.env." + name];
    return value !== undefined && value !== '""' && value !== "";
  };
  if (["VITE_HTTP_URL", "VITE_WS_URL"].some(configured)) {
    throw new Error("Remove VITE_HTTP_URL and VITE_WS_URL. Discode uses the active T3 connection.");
  }
  const keys = Object.keys(connect);
  if (keys.some(configured) && !keys.filter((key) => !key.includes("CLI_OAUTH")).every(configured)) {
    throw new Error("Incomplete T3 Connect overrides. Remove them or supply a complete deployment.");
  }
  if (process.env.DISCODE_WEB === "1" && !keys.some(configured)) {
    const defaults = parseEnv(readFileSync(new URL("../../.env.example", import.meta.url), "utf8"));
    for (const [name, source] of Object.entries(connect)) {
      if (!defaults[source]) throw new Error("Missing public identifier " + source);
      define["import.meta.env." + name] = JSON.stringify(defaults[source]);
    }
  }
  return { ...base, define, plugins: [discodeNavigation(), ...(base.plugins ?? [])] };
});
