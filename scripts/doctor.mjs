const endpoint = "https://mgr.bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp";
const resourceMetadataUrl = "https://mgr.bisquit.host/.well-known/oauth-protected-resource/api/client/extensions/dev.yolki.serveragent/mcp";
const authorizationServer = "https://mgr.bisquit.host";
const oauthBase = `${authorizationServer}/api/auth/extensions/dev.yolki.serveragent/oauth`;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function challengeMetadataUrl(challenge) {
  return challenge?.match(/resource_metadata="([^"]+)"/)?.[1];
}

async function readJson(response, description) {
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${description} failed: HTTP ${response.status} ${response.statusText}${body ? `\n${body.slice(0, 500)}` : ""}`);
  }
  try {
    return JSON.parse(body);
  } catch (error) {
    throw new Error(`${description} returned invalid JSON: ${error.message}`);
  }
}

/**
 * The OAuth discovery chain, in the order a client walks it. Each check returns the
 * line shown once it passes, so a reporter can render progress step by step.
 */
const checks = [
  {
    label: "Unauthenticated challenge",
    async run() {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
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
            clientInfo: { name: "bisquit-agent-kit-doctor", version: "0.1.0" },
          },
        }),
      });

      requireValue(response.status === 401, `MCP endpoint should require OAuth, received HTTP ${response.status}`);
      const challenge = response.headers.get("www-authenticate");
      requireValue(challengeMetadataUrl(challenge) === resourceMetadataUrl, "MCP OAuth challenge has the wrong resource metadata URL");
      return "MCP endpoint requires OAuth and points at the right metadata";
    },
  },
  {
    label: "Protected resource metadata",
    async run() {
      const resource = await readJson(await fetch(resourceMetadataUrl), "Protected resource discovery");
      requireValue(resource.resource === endpoint, "Protected resource metadata has the wrong MCP resource");
      requireValue(resource.authorization_servers?.includes(authorizationServer), "Protected resource metadata has the wrong authorization server");
      requireValue(resource.scopes_supported?.includes("mcp"), "Protected resource metadata does not advertise the mcp scope");
      return "Resource, authorization server, and mcp scope match";
    },
  },
  {
    label: "Authorization server metadata",
    async run() {
      const discovery = await readJson(
        await fetch(`${authorizationServer}/.well-known/oauth-authorization-server`),
        "Authorization server discovery",
      );
      requireValue(discovery.issuer === authorizationServer, "Authorization server metadata has the wrong issuer");
      requireValue(discovery.authorization_endpoint === `${oauthBase}/authorize`, "Authorization server metadata has the wrong authorization endpoint");
      requireValue(discovery.token_endpoint === `${oauthBase}/token`, "Authorization server metadata has the wrong token endpoint");
      requireValue(discovery.registration_endpoint === `${oauthBase}/register`, "Authorization server metadata has the wrong registration endpoint");
      requireValue(discovery.code_challenge_methods_supported?.includes("S256"), "Authorization server does not advertise S256 PKCE");
      return "Issuer, endpoints, dynamic registration, and S256 PKCE are advertised";
    },
  },
];

const consoleReporter = {
  start(label) {
    console.log(`- ${label}`);
  },
  succeed(_label, detail) {
    console.log(`  ok: ${detail}`);
  },
  fail(label) {
    console.error(`  failed: ${label}`);
  },
};

export const mcpEndpoint = endpoint;

/** Walks the discovery chain, reporting each step. Throws on the first failure. */
export async function runDoctor({ reporter = consoleReporter } = {}) {
  for (const check of checks) {
    reporter.start(check.label);
    try {
      reporter.succeed(check.label, await check.run());
    } catch (error) {
      reporter.fail(check.label);
      throw error;
    }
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
    console.log(`\nMCP OAuth discovery OK: ${endpoint}`);
    console.log("Use your MCP client's Authenticate or Connect action to sign in through Bisquit.");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
