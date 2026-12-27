#!/usr/bin/env node

// Resumable upload of local files and folders to a Bisquit server, through a
// signed URL from the MCP tool `get_file_upload_url`.
//
//   node upload.mjs <upload-url> <local-path>...
//
// Folders keep their structure under the URL's directory. A finished file is
// remembered, and a partial one resumes from the offset the server committed,
// so rerunning the same command with a fresh URL continues where it stopped.
// Exit codes: 0 done, 1 failed, 2 usage, 3 the URL expired (get a new one and rerun).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_CHUNK_BYTES = 32 * 1024 * 1024;
const MAX_ATTEMPTS = 6;
const MAX_BACKOFF_MS = 30_000;
const STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class ExpiredError extends Error {}

/** Local files to send, each with its path relative to the upload directory. */
export async function collect(paths) {
  const files = [];
  for (const path of paths) {
    const absolute = resolve(path);
    const info = await stat(absolute);
    if (info.isFile()) {
      files.push({ local: absolute, remote: basename(absolute), size: info.size, mtimeMs: info.mtimeMs });
    } else if (info.isDirectory()) {
      await walk(absolute, dirname(absolute), files);
    } else {
      throw new Error(`${path} is neither a file nor a folder.`);
    }
  }
  return files;
}

async function walk(directory, base, files) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(path, base, files);
    } else if (entry.isFile()) {
      const info = await stat(path);
      files.push({ local: path, remote: relative(base, path).split(sep).join("/"), size: info.size, mtimeMs: info.mtimeMs });
    }
  }
}

/**
 * Remembers finished files until an interrupted batch succeeds.
 */
export function openState(path) {
  let entries = {};
  try {
    entries = JSON.parse(readFileSync(path, "utf8"));
  } catch {}
  const now = Date.now();
  for (const [key, finishedAt] of Object.entries(entries)) {
    if (now - finishedAt > STATE_TTL_MS) delete entries[key];
  }
  const save = () => {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}`;
    writeFileSync(temporary, JSON.stringify(entries));
    renameSync(temporary, path);
  };
  return {
    has: (key) => key in entries,
    add: (key) => {
      entries[key] = Date.now();
      save();
    },
    forget: (keys) => {
      for (const key of keys) delete entries[key];
      save();
    },
  };
}

export function fileKey(uploadUrl, file) {
  const url = new URL(uploadUrl);
  // The node authenticates the JWT. Use its server UUID only to partition local progress.
  const token = url.searchParams.get("token");
  let server;
  try {
    server = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).server_uuid;
  } catch {
    // Opaque tokens can only share progress with the same signed URL.
  }
  const identity = [url.origin, url.pathname, server || token, url.searchParams.get("directory") ?? "/",
    file.local, file.remote, file.size, file.mtimeMs];
  return createHash("sha256").update(identity.join("\0")).digest("hex");
}

function targetUrl(uploadUrl, remote) {
  return `${uploadUrl}&file=${encodeURIComponent(remote)}`;
}

function offsetOf(response) {
  const value = response.headers.get("upload-offset");
  return value && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
}

function backoff(response, attempt) {
  const retryAfter = Number(response?.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  return Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Sends one request, retrying network errors, 429 and 5xx with backoff. */
async function send(url, init) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (attempt + 1 >= MAX_ATTEMPTS) throw error;
      await sleep(backoff(undefined, attempt));
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new ExpiredError("The upload URL expired or was rejected.");
    }
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt + 1 >= MAX_ATTEMPTS) return response;
    await sleep(backoff(response, attempt));
  }
}

async function failure(response, action) {
  const detail = (await response.text()).slice(0, 300).trim();
  return new Error(`${action} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
}

async function committedOffset(url) {
  const response = await send(url, { method: "HEAD" });
  if (response.status === 404) return 0;
  if (!response.ok) throw await failure(response, "Reading the upload offset");
  return offsetOf(response) ?? 0;
}

/** Uploads one file from the server's committed offset to the end. */
export async function uploadFile(uploadUrl, file, { chunkBytes = DEFAULT_CHUNK_BYTES, onProgress } = {}) {
  const url = targetUrl(uploadUrl, file.remote);
  let offset = await committedOffset(url);
  if (offset > file.size) {
    // A partial from a different, larger file; start over.
    const reset = await send(url, { method: "DELETE" });
    if (!reset.ok) throw await failure(reset, "Resetting the partial upload");
    offset = 0;
  }

  const handle = await open(file.local, "r");
  try {
    let conflicts = 0;
    for (;;) {
      const end = Math.min(offset + chunkBytes, file.size);
      const last = end >= file.size;
      const chunk = Buffer.alloc(end - offset);
      let read = 0;
      while (read < chunk.length) {
        const { bytesRead } = await handle.read(chunk, read, chunk.length - read, offset + read);
        if (!bytesRead) throw new Error(`${file.remote}: file shortened during upload.`);
        read += bytesRead;
      }

      const response = await send(url, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/offset+octet-stream",
          "Upload-Offset": String(offset),
          "Upload-Length": String(file.size),
          ...(last ? { "Upload-Complete": "?1" } : {}),
        },
        body: chunk,
      });

      if (response.status === 409) {
        // The server holds a different length than we assumed; continue from its offset.
        if (++conflicts > 5) throw new Error(`${file.remote}: the server keeps rejecting the upload offset.`);
        offset = offsetOf(response) ?? (await committedOffset(url));
        continue;
      }
      if (!response.ok) throw await failure(response, `Uploading ${file.remote}`);

      conflicts = 0;
      offset = offsetOf(response) ?? end;
      if (offset !== end) throw new Error(`${file.remote}: unexpected upload offset ${offset}, expected ${end}.`);
      onProgress?.(file, offset);
      if (last) return;
    }
  } finally {
    await handle.close();
  }
}

/** Uploads every file in order and reports what finished, was skipped, or remains. */
export async function uploadAll(uploadUrl, paths, { chunkBytes, statePath, onProgress } = {}) {
  const files = await collect(paths);
  const state = openState(statePath ?? join(tmpdir(), "bisquit-agent-kit", "uploads.json"));
  const uploaded = [];
  const skipped = [];
  const keys = files.map((file) => fileKey(uploadUrl, file));

  for (const [index, file] of files.entries()) {
    const key = keys[index];
    if (state.has(key)) {
      skipped.push(file.remote);
      continue;
    }
    try {
      await uploadFile(uploadUrl, file, { chunkBytes, onProgress });
    } catch (error) {
      error.progress = { uploaded, skipped, remaining: files.slice(index).map((entry) => entry.remote) };
      throw error;
    }
    state.add(key);
    uploaded.push({ path: file.remote, bytes: file.size });
  }
  if (keys.length) state.forget(keys);
  return { uploaded, skipped };
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

async function main(argv) {
  const [uploadUrl, ...paths] = argv;
  if (!uploadUrl || paths.length === 0 || !/^https?:\/\/.+[?&]token=/.test(uploadUrl)) {
    console.error("Usage: node upload.mjs <upload-url from get_file_upload_url> <local-path>...");
    return 2;
  }

  try {
    const result = await uploadAll(uploadUrl, paths, {
      onProgress: (file, offset) => {
        const percent = file.size === 0 ? 100 : Math.floor((offset / file.size) * 100);
        console.error(`${file.remote}: ${percent}% (${formatBytes(offset)} of ${formatBytes(file.size)})`);
      },
    });
    console.log(JSON.stringify({ ok: true, ...result }));
    return 0;
  } catch (error) {
    const expired = error instanceof ExpiredError;
    console.log(
      JSON.stringify({
        ok: false,
        expired,
        error: expired
          ? "The upload URL expired. Get a new one with get_file_upload_url and rerun the same command; finished files are skipped and partial ones resume."
          : error.message,
        ...error.progress,
      }),
    );
    return expired ? 3 : 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
