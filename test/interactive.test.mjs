import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { detectTargets, nativeInstallPlan, oauthPlan, runInteractive } from "../scripts/lib/interactive.mjs";

const DOWN = "[B";
const SPACE = " ";
const ENTER = "\r";

test("native marketplace plans use the selected client", () => {
  assert.deepEqual(nativeInstallPlan("codex", "install"), [
    ["codex", ["plugin", "marketplace", "add", "Bisquit-Host/agent-kit"]],
    ["codex", ["plugin", "add", "agent-kit@bisquit"]],
  ]);
  assert.deepEqual(nativeInstallPlan("claude", "update"), [
    ["claude", ["plugin", "update", "agent-kit@bisquit"]],
  ]);
  assert.deepEqual(nativeInstallPlan("cursor", "install"), []);
});

test("OAuth plans use each client's supported authentication entry point", () => {
  assert.deepEqual(oauthPlan("codex"), ["codex", ["mcp", "login", "bisquit"]]);
  assert.deepEqual(oauthPlan("cursor"), ["cursor-agent", ["mcp", "login", "bisquit"]]);
  assert.deepEqual(oauthPlan("opencode"), ["opencode", ["mcp", "auth", "bisquit"]]);
  assert.deepEqual(oauthPlan("claude"), ["claude", []]);
  assert.equal(oauthPlan("generic"), undefined);
});

test("client detection reports only clients with an existing configuration directory", (context) => {
  const home = mkdtempSync(join(tmpdir(), "bisquit-agent-kit-"));
  context.after(() => rmSync(home, { recursive: true }));
  mkdirSync(join(home, ".cursor"));
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });

  assert.deepEqual(detectTargets({ home, environment: {} }), ["cursor", "opencode"]);
});

test("interactive installer passes the selected clients and action to the installer", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => input;
  output.isTTY = true;
  output.resume();

  let selection;
  const installation = runInteractive({
    input,
    output,
    detected: [],
    targetInstaller(options) {
      selection = options;
    },
  });

  // Client picker: move to "Other MCP client", toggle it, submit.
  const keystrokes = [DOWN, DOWN, DOWN, DOWN, SPACE, ENTER, ENTER, ENTER];
  for (const key of keystrokes) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    input.write(key);
  }

  await installation;
  input.end();

  assert.deepEqual(selection, { hosts: ["generic"], action: "install", authenticate: false });
});
