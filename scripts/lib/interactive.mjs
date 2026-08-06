import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { endpoint, installOrUpdate, bundledSkills } from "./installer.mjs";
import { createUi, definitionList, pc, shortPath } from "./ui.mjs";

const repository = "Bisquit-Host/agent-kit";

export const targets = [
  { id: "codex", label: "Codex", hint: "plugin marketplace" },
  { id: "claude", label: "Claude Code", hint: "plugin marketplace" },
  { id: "cursor", label: "Cursor", hint: "~/.cursor/mcp.json" },
  { id: "opencode", label: "OpenCode", hint: "global opencode config" },
  { id: "generic", label: "Other MCP client", hint: "skills only, manual MCP setup" },
];

export const targetIds = targets.map((target) => target.id);

export function targetLabel(host) {
  return targets.find((target) => target.id === host)?.label ?? host;
}

/**
 * Clients whose configuration directory already exists. Used only to preselect
 * sensible defaults in the interactive picker.
 */
export function detectTargets({ home = homedir(), environment = process.env } = {}) {
  const configBase = environment.XDG_CONFIG_HOME || join(home, ".config");
  const directories = {
    codex: join(home, ".codex"),
    claude: join(home, ".claude"),
    cursor: join(home, ".cursor"),
    opencode: join(configBase, "opencode"),
  };
  return Object.entries(directories)
    .filter(([, directory]) => existsSync(directory))
    .map(([id]) => id);
}

export function nativeInstallPlan(host, action) {
  if (host === "codex") {
    return action === "update"
      ? [
          ["codex", ["plugin", "marketplace", "upgrade", "bisquit"]],
          ["codex", ["plugin", "add", "agent-kit@bisquit"]],
        ]
      : [
          ["codex", ["plugin", "marketplace", "add", repository]],
          ["codex", ["plugin", "add", "agent-kit@bisquit"]],
        ];
  }
  if (host === "claude") {
    return action === "update"
      ? [["claude", ["plugin", "update", "agent-kit@bisquit"]]]
      : [
          ["claude", ["plugin", "marketplace", "add", repository]],
          ["claude", ["plugin", "install", "agent-kit@bisquit"]],
        ];
  }
  return [];
}

export function oauthPlan(host) {
  if (host === "codex") return ["codex", ["mcp", "login", "bisquit"]];
  if (host === "cursor") return ["cursor-agent", ["mcp", "login", "bisquit"]];
  if (host === "opencode") return ["opencode", ["mcp", "auth", "bisquit"]];
  if (host === "claude") return ["claude", []];
  return undefined;
}

/**
 * Runs an installer subcommand. Background steps are captured behind a spinner and
 * only surface their output on failure; `interactive` steps (an agent CLI we hand
 * the terminal to, such as Claude Code's /mcp flow) inherit stdio instead.
 */
export function runCommand(command, args, { ui = createUi(), interactive = false } = {}) {
  const line = [command, ...args].join(" ");

  if (interactive) {
    ui.log.step(`${pc.dim("$")} ${line}`);
    const result = spawnSync(command, args, { stdio: "inherit", shell: process.platform === "win32" });
    assertCommandSucceeded(command, result);
    return;
  }

  const progress = ui.spinner();
  progress.start(`${pc.dim("$")} ${line}`);
  const result = spawnSync(command, args, { encoding: "utf8", shell: process.platform === "win32" });

  if (result.error || result.status !== 0) {
    progress.stop(`${pc.dim("$")} ${line}`, 2);
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    if (output) ui.log.message(pc.dim(output));
    assertCommandSucceeded(command, result);
  }
  progress.stop(`${pc.dim("$")} ${line}`);
}

function assertCommandSucceeded(command, result) {
  if (result.error?.code === "ENOENT") {
    throw new Error(`${command} is not installed or is not available on PATH.`);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status ?? "unknown"}.`);
  }
}

/** The note shown before anything is written, so the run can still be cancelled. */
export function summarize({ hosts, action, authenticate, force }) {
  const rows = [
    ["Clients", hosts.map((host) => pc.cyan(targetLabel(host))).join(", ")],
    ["Action", action === "install" ? "Install" : "Update"],
    ["Skills", bundledSkills().map((skill) => skill.name).join("\n")],
    ["OAuth", authenticate ? "Start the client flow afterwards" : pc.dim("Not started")],
  ];
  if (force) rows.push(["Force", pc.yellow("Replaces locally modified skill files")]);
  return definitionList(rows);
}

function reportFileInstall(ui, result, host, action) {
  const rows = [
    ["Skills", result.updatedSkills.length > 0 ? result.updatedSkills.join("\n") : pc.dim("already current")],
    ["Directory", pc.dim(shortPath(result.skillsDirectory))],
  ];
  if (result.configPath) rows.push(["Config", pc.dim(shortPath(result.configPath))]);
  ui.note(definitionList(rows), `${action === "install" ? "Installed" : "Updated"} ${targetLabel(host)}`);
}

export function installTarget(
  { host, action = "install", force = false, authenticate = false },
  { ui = createUi(), commandRunner = runCommand } = {},
) {
  if (!targetIds.includes(host)) {
    throw new Error(`Unsupported client: ${host}. Expected one of: ${targetIds.join(", ")}.`);
  }
  if (action !== "install" && action !== "update") {
    throw new Error(`Unsupported action: ${action}`);
  }

  const nativePlan = nativeInstallPlan(host, action);
  if (nativePlan.length > 0) {
    for (const [command, args] of nativePlan) commandRunner(command, args, { ui });
    ui.log.success(`${action === "install" ? "Installed" : "Updated"} ${pc.cyan(targetLabel(host))}`);
  } else {
    reportFileInstall(ui, installOrUpdate({ host, force }), host, action);
  }

  if (host === "generic") {
    ui.note(
      definitionList([
        ["Transport", "Streamable HTTP"],
        ["Auth", pc.dim("OAuth in the client, no header or API key")],
      ]),
      "Configure your MCP client",
    );
    ui.log.message(`${pc.dim("URL")}  ${endpoint}`);
    return;
  }

  if (!authenticate) {
    ui.log.info(`OAuth is not started. Re-run with ${pc.cyan("--auth")} or use your client's MCP controls.`);
    return;
  }

  const auth = oauthPlan(host);
  if (host === "claude") {
    ui.log.info(`Claude Code opens now. Run ${pc.cyan("/mcp")}, select ${pc.cyan("bisquit")}, then Authenticate.`);
    if (auth) commandRunner(auth[0], auth[1], { ui, interactive: true });
    ui.log.info("Claude Code closed. Completing the /mcp flow makes OAuth ready for the next session.");
    return;
  }

  if (auth) commandRunner(auth[0], auth[1], { ui, interactive: true });
  ui.log.success("Authentication completed.");
}

/** Installs or updates several clients in one run, sharing a single summary. */
export function installTargets(
  { hosts, action = "install", force = false, authenticate = false },
  { ui = createUi(), commandRunner = runCommand } = {},
) {
  for (const host of hosts) {
    installTarget({ host, action, force, authenticate }, { ui, commandRunner });
  }
}

export async function runInteractive({
  input,
  output,
  ui = createUi({ input, output }),
  commandRunner = runCommand,
  targetInstaller = installTargets,
  detected = detectTargets(),
  yes = false,
} = {}) {
  ui.log.message(pc.dim("Install the Bisquit MCP connection and the shared server skills."));

  const hosts = await ui.multiselect({
    message: "Where do you want to use it?",
    options: targets.map((target) => ({
      value: target.id,
      label: target.label,
      hint: detected.includes(target.id) ? "detected" : target.hint,
    })),
    initialValues: detected,
    required: true,
  });

  const action = await ui.select({
    message: "Install or update?",
    options: [
      { value: "install", label: "Install", hint: "first time setup" },
      { value: "update", label: "Update", hint: "refresh an existing installation" },
    ],
  });

  const canAuthenticate = hosts.some((host) => host !== "generic");
  const authenticate = canAuthenticate
    ? await ui.confirm({ message: "Start the OAuth flow after installing?", initialValue: true })
    : false;

  ui.note(summarize({ hosts, action, authenticate, force: false }), "Summary");
  ui.log.message(`${pc.dim("MCP")}  ${pc.dim(endpoint)}`);

  if (!yes) {
    const proceed = await ui.confirm({ message: "Proceed?", initialValue: true });
    if (!proceed) {
      ui.cancel("Nothing was installed.");
      return false;
    }
  }

  targetInstaller({ hosts, action, authenticate }, { ui, commandRunner });
  return true;
}
