import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyEdits, modify, parse } from "jsonc-parser";

export const endpoint = "https://bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const bundleRoot = join(repositoryRoot, "plugins", "agent-kit");
const packageVersion = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8")).version;

function hashDirectory(directory) {
  const hash = createHash("sha256");

  function visit(current) {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        visit(path);
      } else if (entry.isFile()) {
        hash.update(relative(directory, path));
        hash.update("\0");
        hash.update(readFileSync(path));
        hash.update("\0");
      }
    }
  }

  visit(directory);
  return hash.digest("hex");
}

function writeAtomic(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.agent-kit-${process.pid}`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
}

function readState(path) {
  if (!existsSync(path)) return { schemaVersion: 1, skills: {}, hosts: {} };

  const state = JSON.parse(readFileSync(path, "utf8"));
  if (state.schemaVersion !== 1 || typeof state.skills !== "object" || typeof state.hosts !== "object") {
    throw new Error(`Unsupported installer state at ${path}`);
  }
  return state;
}

function resolvePaths(home, environment) {
  const configBase = environment.XDG_CONFIG_HOME || join(home, ".config");
  const dataBase = environment.XDG_DATA_HOME || join(home, ".local", "share");
  return {
    skills: join(home, ".agents", "skills"),
    state: join(dataBase, "bisquit-agent-kit", "state.json"),
    openCodeDirectory: join(configBase, "opencode"),
  };
}

function openCodeConfigPath(directory) {
  const json = join(directory, "opencode.json");
  const jsonc = join(directory, "opencode.jsonc");

  if (existsSync(json) && existsSync(jsonc)) {
    throw new Error(`Both ${json} and ${jsonc} exist. Keep one global OpenCode config before installing.`);
  }
  return existsSync(jsonc) ? jsonc : json;
}

function configureOpenCode(directory) {
  const path = openCodeConfigPath(directory);
  const source = existsSync(path) ? readFileSync(path, "utf8") : "{}\n";
  const errors = [];
  const config = parse(source, errors, { allowTrailingComma: true, disallowComments: false });

  if (errors.length > 0 || !config || Array.isArray(config) || typeof config !== "object") {
    throw new Error(`Cannot safely update invalid OpenCode configuration at ${path}`);
  }
  if (config.mcp !== undefined && (config.mcp === null || Array.isArray(config.mcp) || typeof config.mcp !== "object")) {
    throw new Error(`OpenCode field mcp must be an object in ${path}`);
  }

  const server = {
    type: "remote",
    url: endpoint,
    oauth: false,
    headers: {
      Authorization: "Bearer {env:BISQUIT_API_KEY}",
    },
  };
  const pathSegments = config.mcp?.servers && typeof config.mcp.servers === "object"
    ? ["mcp", "servers", "bisquit"]
    : ["mcp", "bisquit"];
  const edits = modify(source, pathSegments, server, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  const updated = applyEdits(source, edits);

  if (updated !== source) writeAtomic(path, updated);
  return path;
}

function skillPlan(skillsRoot, state, force) {
  const sourceRoot = join(bundleRoot, "skills");
  const names = readdirSync(sourceRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  return names.map((name) => {
    const source = join(sourceRoot, name);
    const destination = join(skillsRoot, name);
    if (dirname(destination) !== skillsRoot || basename(destination) !== name) {
      throw new Error(`Refusing unsafe skill destination: ${destination}`);
    }

    const sourceHash = hashDirectory(source);
    const currentHash = existsSync(destination) ? hashDirectory(destination) : undefined;
    const installedHash = state.skills[name]?.hash;
    const changedByUser = currentHash && installedHash && currentHash !== installedHash;
    const untrackedConflict = currentHash && !installedHash && currentHash !== sourceHash;

    if ((changedByUser || untrackedConflict) && !force) {
      throw new Error(`${destination} contains untracked or locally modified files. Re-run with --force to replace it.`);
    }

    return { name, source, destination, sourceHash, currentHash };
  });
}

function applySkillPlan(plan) {
  for (const skill of plan) {
    if (skill.currentHash === skill.sourceHash) continue;

    mkdirSync(dirname(skill.destination), { recursive: true });
    const temporary = `${skill.destination}.agent-kit-${process.pid}`;
    if (existsSync(temporary)) rmSync(temporary, { recursive: true });
    cpSync(skill.source, temporary, { recursive: true });
    if (existsSync(skill.destination)) rmSync(skill.destination, { recursive: true });
    renameSync(temporary, skill.destination);
  }
}

export function installOrUpdate({ host, force = false, home = homedir(), environment = process.env }) {
  if (host !== "opencode" && host !== "generic") {
    throw new Error("The installer supports opencode and generic. Codex, Claude, and Cursor use their native marketplaces.");
  }

  const paths = resolvePaths(home, environment);
  const state = readState(paths.state);
  const plan = skillPlan(paths.skills, state, force);
  const configPath = host === "opencode" ? configureOpenCode(paths.openCodeDirectory) : undefined;

  applySkillPlan(plan);

  for (const skill of plan) {
    state.skills[skill.name] = { hash: skill.sourceHash };
  }
  state.packageVersion = packageVersion;
  state.hosts[host] = {
    installedAt: new Date().toISOString(),
    ...(configPath ? { configPath } : {}),
  };
  writeAtomic(paths.state, `${JSON.stringify(state, null, 2)}\n`);

  return {
    configPath,
    skillsDirectory: paths.skills,
    statePath: paths.state,
    updatedSkills: plan.filter((skill) => skill.currentHash !== skill.sourceHash).map((skill) => skill.name),
    version: packageVersion,
  };
}
