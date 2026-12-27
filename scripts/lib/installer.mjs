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

export const endpoint = "https://mgr.bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const bundleRoot = join(repositoryRoot, "plugins", "agent-kit");
export const packageVersion = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8")).version;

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
    cursorDirectory: join(home, ".cursor"),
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
    enabled: true,
    oauth: {
      scope: "mcp",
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

function configureCursor(directory) {
  const path = join(directory, "mcp.json");
  const source = existsSync(path) ? readFileSync(path, "utf8") : "{}\n";
  const errors = [];
  const config = parse(source, errors, { allowTrailingComma: true, disallowComments: false });

  if (errors.length > 0 || !config || Array.isArray(config) || typeof config !== "object") {
    throw new Error(`Cannot safely update invalid Cursor MCP configuration at ${path}`);
  }
  if (
    config.mcpServers !== undefined &&
    (config.mcpServers === null || Array.isArray(config.mcpServers) || typeof config.mcpServers !== "object")
  ) {
    throw new Error(`Cursor field mcpServers must be an object in ${path}`);
  }

  const edits = modify(
    source,
    ["mcpServers", "bisquit"],
    { type: "http", url: endpoint },
    { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } },
  );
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

function skillDescription(directory) {
  const source = readFileSync(join(directory, "SKILL.md"), "utf8");
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  return frontmatter.match(/^description:\s*(.+)$/m)?.[1].trim() ?? "";
}

/** The skills shipped inside this package, with the hash used to detect local edits. */
export function bundledSkills() {
  const sourceRoot = join(bundleRoot, "skills");
  return readdirSync(sourceRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({
      name,
      description: skillDescription(join(sourceRoot, name)),
      hash: hashDirectory(join(sourceRoot, name)),
    }));
}

/**
 * Compares the bundled skills against what is on disk so `list` can report each
 * skill as missing, current, outdated, or locally modified.
 */
export function installationStatus({ home = homedir(), environment = process.env } = {}) {
  const paths = resolvePaths(home, environment);
  const state = readState(paths.state);

  return {
    bundleVersion: packageVersion,
    installedVersion: state.packageVersion,
    skillsDirectory: paths.skills,
    statePath: paths.state,
    hosts: state.hosts,
    skills: bundledSkills().map((skill) => {
      const destination = join(paths.skills, skill.name);
      const currentHash = existsSync(destination) ? hashDirectory(destination) : undefined;
      let status = "modified";
      if (!currentHash) status = "missing";
      else if (currentHash === skill.hash) status = "current";
      else if (currentHash === state.skills[skill.name]?.hash) status = "outdated";
      return { ...skill, status };
    }),
  };
}

export function installOrUpdate({ host, force = false, home = homedir(), environment = process.env }) {
  if (host !== "cursor" && host !== "opencode" && host !== "generic") {
    throw new Error("The file installer supports cursor, opencode, and generic clients.");
  }

  const paths = resolvePaths(home, environment);
  const state = readState(paths.state);
  const plan = skillPlan(paths.skills, state, force);
  const configPath =
    host === "opencode"
      ? configureOpenCode(paths.openCodeDirectory)
      : host === "cursor"
        ? configureCursor(paths.cursorDirectory)
        : undefined;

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
