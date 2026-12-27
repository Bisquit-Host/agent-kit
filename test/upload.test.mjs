import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ExpiredError, uploadAll } from "../plugins/agent-kit/skills/upload-files/scripts/upload.mjs";

/** A stand-in for the node's resumable upload endpoint. */
async function fakeNode(context) {
  const node = { partial: new Map(), finished: new Map(), received: 0, validTokens: new Set(["one"]), staleHeads: 0 };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const key = `${url.searchParams.get("directory")}|${url.searchParams.get("file")}`;
    if (!node.validTokens.has(url.searchParams.get("token").split(".").at(-1))) {
      response.writeHead(401).end();
      return;
    }
    const current = node.partial.get(key) ?? Buffer.alloc(0);

    if (request.method === "HEAD") {
      const reported = node.staleHeads > 0 ? 0 : current.length;
      node.staleHeads = Math.max(0, node.staleHeads - 1);
      response.writeHead(200, { "upload-offset": String(reported) }).end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (Number(request.headers["upload-offset"]) !== current.length) {
      response.writeHead(409, { "upload-offset": String(current.length) }).end();
      return;
    }
    const next = Buffer.concat([current, body]);
    node.received += body.length;
    if (request.headers["upload-complete"] === "?1") {
      assert.equal(next.length, Number(request.headers["upload-length"]));
      node.finished.set(key, next);
      node.partial.delete(key);
    } else {
      node.partial.set(key, next);
    }
    response.writeHead(204, { "upload-offset": String(next.length) }).end();
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  context.after(() => server.close());
  node.url = (token, serverId = "alpha") => {
    const payload = Buffer.from(JSON.stringify({ server_uuid: serverId })).toString("base64url");
    return `http://127.0.0.1:${server.address().port}/upload/file?token=header.${payload}.${token}&directory=%2Fplugins`;
  };
  return node;
}

function workspace(context) {
  const root = mkdtempSync(join(tmpdir(), "bisquit-upload-"));
  context.after(() => rmSync(root, { recursive: true }));
  return root;
}

test("uploads files and folders in chunks, keeping folder structure", async (context) => {
  const node = await fakeNode(context);
  const root = workspace(context);
  writeFileSync(join(root, "Essentials.jar"), Buffer.alloc(2500, 1));
  mkdirSync(join(root, "worlds", "nether"), { recursive: true });
  writeFileSync(join(root, "worlds", "level.dat"), "level");
  writeFileSync(join(root, "worlds", "nether", "empty.dat"), "");

  const result = await uploadAll(node.url("one"), [join(root, "Essentials.jar"), join(root, "worlds")], {
    chunkBytes: 1000,
    statePath: join(root, "state.json"),
  });

  assert.deepEqual(result.uploaded.map((file) => file.path).sort(), [
    "Essentials.jar",
    "worlds/level.dat",
    "worlds/nether/empty.dat",
  ]);
  assert.equal(node.finished.get("/plugins|Essentials.jar").length, 2500);
  assert.equal(node.finished.get("/plugins|worlds/nether/empty.dat").length, 0);
});

test("an expired URL stops the run, and a rerun resumes without resending bytes", async (context) => {
  const node = await fakeNode(context);
  const root = workspace(context);
  const statePath = join(root, "state.json");
  writeFileSync(join(root, "a.jar"), Buffer.alloc(1500, 2));
  writeFileSync(join(root, "b.jar"), Buffer.alloc(3000, 3));
  const paths = [join(root, "a.jar"), join(root, "b.jar")];

  let chunks = 0;
  await assert.rejects(
    uploadAll(node.url("one"), paths, {
      chunkBytes: 1000,
      statePath,
      onProgress: () => {
        // a.jar takes two chunks; expire the token after b.jar's first.
        if (++chunks === 3) node.validTokens.delete("one");
      },
    }),
    (error) => error instanceof ExpiredError && error.progress.remaining[0] === "b.jar",
  );
  assert.equal(node.partial.get("/plugins|b.jar").length, 1000);

  node.validTokens.add("two");
  // A second server on the same node has its own destination.
  const other = await uploadAll(node.url("two", "beta"), [paths[0]], { statePath });
  assert.deepEqual(other.uploaded, [{ path: "a.jar", bytes: 1500 }]);
  const receivedBefore = node.received;
  const result = await uploadAll(node.url("two"), paths, { chunkBytes: 1000, statePath });

  assert.deepEqual(result.skipped, ["a.jar"]);
  assert.deepEqual(result.uploaded, [{ path: "b.jar", bytes: 3000 }]);
  assert.equal(node.received - receivedBefore, 2000);
  assert.equal(node.finished.get("/plugins|b.jar").length, 3000);
  const repeat = await uploadAll(node.url("two"), [paths[0]], { statePath });
  assert.deepEqual(repeat.uploaded, [{ path: "a.jar", bytes: 1500 }]);
});

test("a stale offset is corrected from the server's 409", async (context) => {
  const node = await fakeNode(context);
  const root = workspace(context);
  writeFileSync(join(root, "c.jar"), Buffer.alloc(2000, 4));
  // 700 bytes are already committed, but the first HEAD reports none.
  node.partial.set("/plugins|c.jar", Buffer.alloc(700, 4));
  node.staleHeads = 1;

  const result = await uploadAll(node.url("one"), [join(root, "c.jar")], {
    chunkBytes: 1000,
    statePath: join(root, "state.json"),
  });

  assert.deepEqual(result.uploaded, [{ path: "c.jar", bytes: 2000 }]);
  assert.equal(node.finished.get("/plugins|c.jar").length, 2000);
  assert.equal(node.received, 1300);
});
