# Bisquit Agent Kit

One distributable package for operating Bisquit game servers from Codex, Claude Code, Cursor, OpenCode, and generic Agent Skills clients.

```text
.agents/plugins/marketplace.json   Codex marketplace
.claude-plugin/marketplace.json   Claude Code marketplace
.cursor-plugin/marketplace.json   Cursor marketplace
plugins/agent-kit/                Shared plugin bundle
scripts/                          Installer, updater, validation, and release tools
```

The bundle contains the remote MCP connection plus skills for general game-server operation and schedule automation. `list_servers` is lightweight discovery; `get_server` returns the complete server snapshot with live resources and power state when available.

## Authentication

Create a Bisquit API key with access to the servers and actions the agent should use. Do not commit it.

Codex, Cursor, OpenCode, generic clients, and the diagnostic command use:

```sh
export BISQUIT_API_KEY="your-api-key"
```

Claude Code asks for the API key during plugin setup and stores it as sensitive configuration.

The MCP endpoint is fixed and cannot be overridden:

```text
https://bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp
```

## Install and update

### Codex

Add the GitHub marketplace and install the plugin:

```sh
codex plugin marketplace add Bisquit-Host/agent-kit
codex plugin add agent-kit@bisquit
```

Update the marketplace snapshot and reinstall the current plugin version:

```sh
codex plugin marketplace upgrade bisquit
codex plugin add agent-kit@bisquit
```

Start a new Codex session after installing or updating so its skills and MCP tools are loaded.

### Claude Code

```sh
claude plugin marketplace add Bisquit-Host/agent-kit
claude plugin install agent-kit@bisquit
```

Update and reload without restarting Claude Code:

```sh
claude plugin update agent-kit@bisquit
```

Then run `/reload-plugins` in the active Claude Code session. Marketplace auto-update can also be enabled in Claude's plugin manager.

### Cursor

Import `https://github.com/Bisquit-Host/agent-kit` as a team marketplace, or install `agent-kit` from the public Cursor Marketplace after it is submitted. The marketplace manifest is at `.cursor-plugin/marketplace.json`.

Publish updates by bumping the plugin version, pushing the release, and refreshing the repository from Cursor's marketplace controls.

### OpenCode

The npm installer safely merges the fixed MCP connection into the global OpenCode JSON or JSONC configuration and installs the shared skills:

```sh
npx --yes @bisquit/agent-kit@latest install opencode
```

Update with:

```sh
npx --yes @bisquit/agent-kit@latest update opencode
```

The installer preserves unrelated configuration and JSONC comments. It refuses to overwrite locally modified skill files unless `--force` is explicitly passed.

### Generic Agent Skills clients

Install or update the skills under `~/.agents/skills`:

```sh
npx --yes @bisquit/agent-kit@latest install generic
npx --yes @bisquit/agent-kit@latest update generic
```

Configure the client separately with the fixed Streamable HTTP endpoint and an `Authorization: Bearer <api-key>` header.

## Diagnostics

Test authentication and MCP initialization without printing the API key:

```sh
BISQUIT_API_KEY="your-api-key" npx --yes @bisquit/agent-kit@latest doctor
```

The installer records managed skill hashes in `~/.local/share/bisquit-agent-kit/state.json`. This lets updates distinguish an installed version from local user changes.

## Local development

Install the repository as a local marketplace:

```sh
codex plugin marketplace add /absolute/path/to/agent-kit
codex plugin add agent-kit@bisquit

claude plugin marketplace add /absolute/path/to/agent-kit
claude plugin install agent-kit@bisquit
```

Validate the repository:

```sh
npm install
npm run check
npm pack --dry-run
```

## Release

Set one version across npm and all three plugin manifests:

```sh
npm run version:set -- 0.2.0
npm run check
```

Commit that change, tag it as `v0.2.0`, push the tag, and publish `@bisquit/agent-kit` to npm. Native marketplaces update from the Git repository; OpenCode and generic clients receive the same release through npm.

The package is currently `UNLICENSED`. Choose a release license before public distribution if source reuse should be permitted.
