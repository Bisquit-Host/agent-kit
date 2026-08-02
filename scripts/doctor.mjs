const endpoint = "https://bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp";

function parseResponse(contentType, body) {
  if (contentType.includes("text/event-stream")) {
    const data = body
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice(5)
      .trim();
    return data ? JSON.parse(data) : undefined;
  }
  return JSON.parse(body);
}

export async function runDoctor() {
  const apiKey = process.env.BISQUIT_API_KEY;
  if (!apiKey) {
    throw new Error("BISQUIT_API_KEY is required. The doctor never reads keys from files.");
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: {
          name: "bisquit-agent-kit-doctor",
          version: "0.1.0",
        },
      },
    }),
  });

  const body = await response.text();
  if (!response.ok) {
    throw new Error(`MCP connection failed: HTTP ${response.status} ${response.statusText}${body ? `\n${body.slice(0, 500)}` : ""}`);
  }

  try {
    const message = parseResponse(response.headers.get("content-type") || "", body);
    if (!message?.result?.serverInfo) throw new Error("initialize response did not include serverInfo");
    const { name, version } = message.result.serverInfo;
    console.log(`MCP connection OK: ${name}${version ? ` ${version}` : ""}`);
  } catch (error) {
    throw new Error(`MCP returned an unreadable initialize response: ${error.message}`);
  }
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isDirectRun) {
  if (process.argv.length > 2) {
    console.error("The MCP endpoint is fixed; doctor does not accept arguments.");
    process.exit(1);
  }
  try {
    await runDoctor();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
