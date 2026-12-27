#!/usr/bin/env node

import { stdin } from "node:process";
import { runDoctor } from "./doctor.mjs";
import { endpoint, installationStatus, packageVersion } from "./lib/installer.mjs";
import {
  detectTargets,
  installTargets,
  runInteractive,
  summarize,
  targetIds,
  targetLabel,
  targets,
} from "./lib/interactive.mjs";
import { CancelledError, UsageError, badge, createUi, definitionList, pc, shortPath, wrap } from "./lib/ui.mjs";

const bin = "bisquit-agent-kit";

function showHelp() {
  const b = pc.bold;
  const d = pc.dim;
  console.log(`
${badge} ${d(packageVersion)}

${b("Usage:")} ${bin} <command> [clients...] [options]

${b("Commands:")}
  install [clients...]   Install the MCP connection and skills ${d("(alias: add)")}
  update [clients...]    Update an existing installation ${d("(alias: upgrade)")}
  list                   Show bundled skills and what is installed ${d("(alias: ls)")}
  doctor                 Check the MCP OAuth discovery chain

${b("Clients:")}
${targets.map((target) => `  ${pc.cyan(target.id.padEnd(10))} ${target.label.padEnd(17)} ${d(target.hint)}`).join("\n")}

${b("Install Options:")}
  -a, --agent <client>   Add a client, repeatable ${d("(same as a positional client)")}
      --all              Every supported client
      --auth             Start the client OAuth flow after installing
      --force            Replace locally modified skill files
  -y, --yes              Skip confirmation prompts

${b("List Options:")}
      --json             Machine-readable output

${b("Options:")}
  -h, --help             Show this help
  -v, --version          Show the package version

${b("Examples:")}
  ${d("$")} npx @bisquit-host/agent-kit                        ${d("# interactive installer")}
  ${d("$")} npx @bisquit-host/agent-kit install claude --auth
  ${d("$")} npx @bisquit-host/agent-kit install codex cursor -y
  ${d("$")} npx @bisquit-host/agent-kit update opencode
  ${d("$")} npx @bisquit-host/agent-kit list
  ${d("$")} npx @bisquit-host/agent-kit doctor

MCP endpoint ${d(endpoint)}
`);
}

const commandAliases = {
  add: "install",
  i: "install",
  upgrade: "update",
  up: "update",
  ls: "list",
};

function parseArguments(argv) {
  const flags = { auth: false, force: false, yes: false, json: false, all: false, help: false, version: false };
  const clients = [];
  let command;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "-a" || argument === "--agent") {
      const value = argv[index + 1];
      if (!value || value.startsWith("-")) throw new UsageError(`${argument} needs a client name.`);
      clients.push(...value.split(",").filter(Boolean));
      index += 1;
    } else if (argument === "--help" || argument === "-h") flags.help = true;
    else if (argument === "--version" || argument === "-v") flags.version = true;
    else if (argument === "--auth") flags.auth = true;
    else if (argument === "--force" || argument === "-f") flags.force = true;
    else if (argument === "--yes" || argument === "-y") flags.yes = true;
    else if (argument === "--json") flags.json = true;
    else if (argument === "--all") flags.all = true;
    else if (argument.startsWith("-")) throw new UsageError(`Unknown option: ${argument}`);
    else if (!command) command = commandAliases[argument] ?? argument;
    else clients.push(argument);
  }

  return { command, clients, flags };
}

function statusTag(status) {
  if (status === "current") return pc.green("current");
  if (status === "outdated") return pc.yellow("update available");
  if (status === "modified") return pc.yellow("locally modified");
  return pc.dim("not installed");
}

function showList(ui, { json }) {
  const status = installationStatus();
  if (json) {
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  ui.intro();
  ui.note(
    definitionList([
      ["Package", packageVersion],
      ["Installed", status.installedVersion ?? pc.dim("no file installation recorded")],
      ["Directory", pc.dim(shortPath(status.skillsDirectory))],
    ]),
    "Agent Kit",
  );

  ui.log.step(pc.bold("Skills"));
  for (const skill of status.skills) {
    const description = pc.dim(`  ${wrap(skill.description, 70, "  ")}`);
    ui.log.message(`${pc.cyan(skill.name)}  ${statusTag(skill.status)}\n${description}`);
  }

  const hosts = Object.entries(status.hosts);
  if (hosts.length > 0) {
    ui.note(
      definitionList(
        hosts.map(([host, record]) => [
          targetLabel(host),
          pc.dim(record.configPath ? shortPath(record.configPath) : `installed ${record.installedAt.slice(0, 10)}`),
        ]),
      ),
      "Configured clients",
    );
  }

  ui.outro(pc.dim("Codex and Claude Code installations are tracked by their own plugin marketplaces."));
}

async function runDoctorCommand(ui) {
  ui.intro();
  const progress = ui.spinner();
  const reporter = {
    start: (label) => progress.start(label),
    succeed: (label, detail) => progress.stop(`${label} ${pc.dim(detail)}`),
    fail: (label) => progress.stop(pc.red(label), 2),
  };

  await runDoctor({ reporter });
  ui.log.info(`Endpoint ${pc.dim(endpoint)}`);
  ui.outro(
    `${pc.green("OAuth discovery OK.")} ${pc.dim("Use your client's Authenticate action to sign in.")}`,
  );
}

async function resolveClients(ui, { clients, flags }) {
  if (flags.all) return targetIds;
  const unknown = clients.find((client) => !targetIds.includes(client));
  if (unknown) throw new UsageError(`Unsupported client: ${unknown}. Expected one of: ${targetIds.join(", ")}.`);
  if (clients.length > 0) return [...new Set(clients)];

  if (!stdin.isTTY) {
    throw new UsageError(`Name at least one client: ${targetIds.join(", ")}. Or use --all.`);
  }
  const detected = detectTargets();
  return ui.multiselect({
    message: "Where do you want to use it?",
    options: targets.map((target) => ({
      value: target.id,
      label: target.label,
      hint: detected.includes(target.id) ? "detected" : target.hint,
    })),
    initialValues: detected,
    required: true,
  });
}

async function runInstallCommand(ui, action, { clients, flags }) {
  ui.intro();
  const hosts = await resolveClients(ui, { clients, flags });
  const authenticate = flags.auth;

  ui.note(summarize({ hosts, action, authenticate, force: flags.force }), "Summary");
  ui.log.message(`${pc.dim("MCP")}  ${pc.dim(endpoint)}`);

  if (!flags.yes && stdin.isTTY) {
    const proceed = await ui.confirm({ message: "Proceed?", initialValue: true });
    if (!proceed) {
      ui.cancel("Nothing was installed.");
      return;
    }
  }

  installTargets({ hosts, action, authenticate, force: flags.force }, { ui });
  ui.outro(`${pc.green("Done!")} ${pc.dim("Start a new agent session to load the skills.")}`);
}

const ui = createUi();

try {
  const { command, clients, flags } = parseArguments(process.argv.slice(2));

  if (flags.help || command === "help") {
    showHelp();
  } else if (flags.version || command === "version") {
    console.log(packageVersion);
  } else if (!command) {
    if (!stdin.isTTY) {
      showHelp();
      console.error(pc.yellow("The interactive installer needs a terminal. Name a command and client instead."));
      process.exitCode = 1;
    } else {
      ui.intro();
      const installed = await runInteractive({ ui, yes: flags.yes });
      if (installed) ui.outro(`${pc.green("Done!")} ${pc.dim("Start a new agent session to load the skills.")}`);
    }
  } else if (command === "doctor") {
    if (clients.length > 0) throw new UsageError("doctor takes no arguments; the MCP endpoint is fixed.");
    await runDoctorCommand(ui);
  } else if (command === "list") {
    showList(ui, flags);
  } else if (command === "install" || command === "update") {
    await runInstallCommand(ui, command, { clients, flags });
  } else {
    throw new UsageError(`Unknown command: ${command}`);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);

  if (error instanceof CancelledError) {
    ui.cancel("Cancelled.");
    process.exitCode = 130;
  } else if (!ui.started) {
    console.error(`${pc.red("Error:")} ${message}`);
    if (error instanceof UsageError) console.error(pc.dim(`Run \`${bin} --help\` for usage.`));
    process.exitCode = 1;
  } else {
    ui.log.error(message);
    ui.cancel(error instanceof UsageError ? `Run \`${bin} --help\` for usage.` : "Failed.");
    process.exitCode = 1;
  }
}
