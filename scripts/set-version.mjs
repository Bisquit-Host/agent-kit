import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

if (!version || !semver.test(version)) {
  console.error("Usage: npm run version:set -- <semver>");
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  "package.json",
  "package-lock.json",
  "plugins/.codex-plugin/plugin.json",
  "plugins/agent-kit/plugin.json",
  "plugins/agent-kit/.claude-plugin/plugin.json",
  "plugins/agent-kit/.cursor-plugin/plugin.json",
];

for (const file of files) {
  const path = join(root, file);
  const json = JSON.parse(readFileSync(path, "utf8"));
  json.version = version;
  if (file === "package-lock.json") json.packages[""].version = version;
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
}

console.log(`Set Agent Kit version to ${version}`);
