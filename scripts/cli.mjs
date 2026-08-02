#!/usr/bin/env node

import { installOrUpdate } from "./lib/installer.mjs";
import { runDoctor } from "./doctor.mjs";

const usage = `Bisquit Agent Kit

Usage:
  bisquit-agent-kit install <opencode|generic> [--force]
  bisquit-agent-kit update <opencode|generic> [--force]
  bisquit-agent-kit doctor
  bisquit-agent-kit --version

Codex, Claude, and Cursor are installed through their native marketplaces.`;

const [command, host, ...rest] = process.argv.slice(2);

if (!command || command === "help" || command === "--help" || command === "-h") {
  console.log(usage);
  process.exit(0);
}

if (command === "--version" || command === "-v") {
  const { default: packageJson } = await import("../package.json", { with: { type: "json" } });
  console.log(packageJson.version);
  process.exit(0);
}

if (command === "doctor") {
  if (host || rest.length > 0) {
    console.error("doctor does not accept arguments; the MCP endpoint is fixed.");
    process.exit(1);
  }
  await runDoctor();
  process.exit(0);
}

if (command !== "install" && command !== "update") {
  console.error(usage);
  process.exit(1);
}

const force = rest.includes("--force");
if (rest.some((argument) => argument !== "--force")) {
  console.error(`Unknown option: ${rest.find((argument) => argument !== "--force")}`);
  process.exit(1);
}

try {
  const result = installOrUpdate({ host, force });
  const action = command === "install" ? "Installed" : "Updated";
  const skills = result.updatedSkills.length > 0 ? result.updatedSkills.join(", ") : "already current";
  console.log(`${action} Bisquit Agent Kit ${result.version}`);
  console.log(`Skills: ${skills}`);
  console.log(`Skills directory: ${result.skillsDirectory}`);
  if (result.configPath) console.log(`OpenCode configuration: ${result.configPath}`);
  if (host === "generic") {
    console.log("Configure your MCP client with the fixed Bisquit endpoint and a BISQUIT_API_KEY bearer token.");
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
