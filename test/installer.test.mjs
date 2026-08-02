import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { installOrUpdate } from "../scripts/lib/installer.mjs";

function temporaryHome() {
  return mkdtempSync(join(tmpdir(), "bisquit-agent-kit-"));
}

test("OpenCode installation preserves JSONC and is idempotent", (context) => {
  const home = temporaryHome();
  context.after(() => rmSync(home, { recursive: true }));

  const configDirectory = join(home, ".config", "opencode");
  const configPath = join(configDirectory, "opencode.jsonc");
  mkdirSync(configDirectory, { recursive: true });
  writeFileSync(configPath, `{
  // Keep this comment.
  "model": "example/model",
}
`);

  const first = installOrUpdate({ host: "opencode", home, environment: {} });
  const second = installOrUpdate({ host: "opencode", home, environment: {} });
  const config = readFileSync(configPath, "utf8");

  assert.match(config, /Keep this comment/);
  assert.match(config, /https:\/\/bisquit\.host\/api\/client\/extensions\/dev\.yolki\.serveragent\/mcp/);
  assert.match(config, /Bearer \{env:BISQUIT_API_KEY\}/);
  assert.deepEqual(first.updatedSkills, ["manage-server-schedules", "operate-game-servers"]);
  assert.deepEqual(second.updatedSkills, []);
  assert.equal(existsSync(join(home, ".agents", "skills", "operate-game-servers", "SKILL.md")), true);
});

test("updates protect local skill changes unless force is explicit", (context) => {
  const home = temporaryHome();
  context.after(() => rmSync(home, { recursive: true }));

  installOrUpdate({ host: "generic", home, environment: {} });
  const skill = join(home, ".agents", "skills", "operate-game-servers", "SKILL.md");
  writeFileSync(skill, `${readFileSync(skill, "utf8")}\nLocal change.\n`);

  assert.throws(
    () => installOrUpdate({ host: "generic", home, environment: {} }),
    /locally modified files/,
  );

  const result = installOrUpdate({ host: "generic", home, environment: {}, force: true });
  assert.deepEqual(result.updatedSkills, ["operate-game-servers"]);
  assert.doesNotMatch(readFileSync(skill, "utf8"), /Local change/);
});
