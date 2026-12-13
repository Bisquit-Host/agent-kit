import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundle = "plugins/agent-kit";
const endpoint = "https://mgr.bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp";
const errors = [];

function readJson(path) {
  try {
    return JSON.parse(readFileSync(join(root, path), "utf8"));
  } catch (error) {
    errors.push(`${path}: ${error.message}`);
    return undefined;
  }
}

function requireValue(condition, message) {
  if (!condition) errors.push(message);
}

const packageJson = readJson("package.json");
const expectedVersion = packageJson?.version;
const pluginSchema = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const mcpSchema = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";

function readManifest(path) {
  const manifest = readJson(path);
  if (!manifest) return undefined;
  requireValue(manifest.name === "agent-kit", `${path}: name must be agent-kit`);
  requireValue(manifest.version === expectedVersion, `${path}: version must be ${expectedVersion}`);
  return manifest;
}

const pluginManifest = readManifest(`${bundle}/plugin.json`);
const claudeManifest = readManifest(`${bundle}/.claude-plugin/plugin.json`);
const codexManifest = readManifest("plugins/.codex-plugin/plugin.json");
readManifest(`${bundle}/.cursor-plugin/plugin.json`);
const pluginMcp = readJson(`${bundle}/mcp.json`);
const cursorMcp = readJson(`${bundle}/adapters/cursor/mcp.json`);
const openCode = readJson(`${bundle}/adapters/opencode/opencode.json`);

requireValue(pluginManifest?.$schema === pluginSchema, `plugin.json: $schema must be ${pluginSchema}`);
requireValue(
  /^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/.test(pluginManifest?.name ?? "") &&
    !/--|\.\./.test(pluginManifest?.name ?? ""),
  "plugin.json: name must follow the Agent Plugins naming rules",
);
requireValue(
  pluginManifest?.extensions?.["com.openai"]?.interface?.displayName !== undefined,
  "plugin.json: Codex interface belongs under extensions.com.openai",
);
requireValue(pluginMcp?.$schema === mcpSchema, `mcp.json: $schema must be ${mcpSchema}`);
requireValue(pluginMcp?.mcpServers?.bisquit?.type === "streamable-http", "mcp.json: bisquit must use streamable-http");
requireValue(pluginMcp?.mcpServers?.bisquit?.url === endpoint, "Agent Plugins MCP endpoint is out of sync");
requireValue(claudeManifest?.mcpServers?.bisquit?.url === endpoint, "Claude MCP endpoint is out of sync");
requireValue(
  claudeManifest?.userConfig === undefined && claudeManifest?.mcpServers?.bisquit?.headers === undefined,
  "Claude plugin must use MCP OAuth without user-supplied credentials",
);
requireValue(cursorMcp?.mcpServers?.bisquit?.url === endpoint, "Cursor MCP endpoint is out of sync");
requireValue(openCode?.mcp?.bisquit?.url === endpoint, "OpenCode MCP endpoint is out of sync");
requireValue(openCode?.mcp?.bisquit?.enabled === true, "OpenCode MCP server must be enabled");
requireValue(openCode?.mcp?.bisquit?.oauth?.scope === "mcp", "OpenCode MCP auth must request the mcp scope");

for (const [name, server] of [
  ["Agent Plugins", pluginMcp?.mcpServers?.bisquit],
  ["Claude", claudeManifest?.mcpServers?.bisquit],
  ["Cursor", cursorMcp?.mcpServers?.bisquit],
  ["OpenCode", openCode?.mcp?.bisquit],
]) {
  requireValue(server?.headers === undefined, `${name} MCP config must not contain static auth headers`);
  requireValue(server?.bearer_token_env_var === undefined, `${name} MCP config must not use an API-key environment variable`);
}

const codexMarketplace = readJson(".agents/plugins/marketplace.json");
const claudeMarketplace = readJson(".claude-plugin/marketplace.json");
const cursorMarketplace = readJson(".cursor-plugin/marketplace.json");

requireValue(codexMarketplace?.name === "bisquit", "Codex marketplace name must be bisquit");
// A portable manifest at the Codex root takes precedence and reinstates the Agent Plugins byte limit.
requireValue(
  codexMarketplace?.plugins?.[0]?.source?.path === "./plugins" && !existsSync(join(root, "plugins/plugin.json")),
  "Codex must load plugins/.codex-plugin/plugin.json from its own marketplace root",
);
requireValue(
  codexManifest?.skills === "./agent-kit/skills/" && codexManifest?.mcpServers === "./agent-kit/mcp.json",
  "Codex must share the portable skills and MCP configuration",
);
requireValue(
  isDeepStrictEqual(codexManifest?.interface, pluginManifest?.extensions?.["com.openai"]?.interface),
  "Codex interface is out of sync with the portable manifest",
);
requireValue(claudeMarketplace?.name === "bisquit", "Claude marketplace name must be bisquit");
requireValue(
  claudeMarketplace?.plugins?.[0]?.source === "./plugins/agent-kit",
  "Claude marketplace must point to ./plugins/agent-kit",
);
requireValue(cursorMarketplace?.name === "bisquit", "Cursor marketplace name must be bisquit");
requireValue(cursorMarketplace?.metadata?.pluginRoot === "plugins", "Cursor pluginRoot must be plugins");
requireValue(cursorMarketplace?.plugins?.[0]?.source === "agent-kit", "Cursor marketplace must point to agent-kit");

requireValue(packageJson?.bin?.["bisquit-agent-kit"] === "./scripts/cli.mjs", "Package bin is missing");
requireValue(packageJson?.private !== true, "Package must be publishable");

const skillsDirectory = join(root, bundle, "skills");
for (const entry of readdirSync(skillsDirectory, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;

  const skillPath = join(skillsDirectory, entry.name, "SKILL.md");
  requireValue(existsSync(skillPath), `${relative(root, skillPath)}: missing SKILL.md`);
  if (!existsSync(skillPath)) continue;

  const content = readFileSync(skillPath, "utf8");
  const frontmatter = content.match(/^---\n([\s\S]*?)\n---\n/);
  requireValue(Boolean(frontmatter), `${relative(root, skillPath)}: invalid frontmatter`);
  if (!frontmatter) continue;

  const fields = Object.fromEntries(
    frontmatter[1]
      .split("\n")
      .map((line) => line.match(/^([a-z_]+):\s*(.+)$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2]]),
  );
  requireValue(fields.name === entry.name, `${relative(root, skillPath)}: name must match its directory`);
  requireValue(Boolean(fields.description), `${relative(root, skillPath)}: description is required`);
  requireValue(
    Object.keys(fields).every((field) => field === "name" || field === "description"),
    `${relative(root, skillPath)}: only name and description belong in frontmatter`,
  );
}

const forbiddenTokens = [
  "BISQUIT_" + "MCP_URL",
  "BISQUIT_" + "API_KEY",
  "--" + "url",
  "panel" + "_url",
];
const placeholder = "[" + "TODO";
function walk(directory) {
  for (const entry of readdirSync(directory)) {
    if (entry === ".git" || entry === "node_modules") continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }

    const content = readFileSync(path, "utf8");
    if (content.includes(placeholder)) errors.push(`${relative(root, path)}: contains an unfinished placeholder`);
    for (const token of forbiddenTokens) {
      if (content.includes(token)) errors.push(`${relative(root, path)}: contains forbidden endpoint override ${token}`);
    }
  }
}
walk(root);

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log("agent-kit: checks passed");
}
