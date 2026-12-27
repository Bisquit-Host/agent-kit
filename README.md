# Bisquit Agent Kit

One distributable package for operating Bisquit game servers from Codex, Claude Code, Cursor, OpenCode, and generic Agent Skills clients.

The [Agent Plugins 1.0](https://agent-plugins.org/specification) package lives in `plugins/agent-kit/`. The Codex, Claude Code and Cursor marketplaces use client-specific manifests. All clients share the same skills and Bisquit MCP endpoint.

```text
.agents/plugins/marketplace.json     Codex marketplace
.claude-plugin/marketplace.json      Claude Code marketplace
.cursor-plugin/marketplace.json      Cursor marketplace
plugins/.codex-plugin/plugin.json    Codex manifest referencing the shared MCP file and skills
plugins/agent-kit/plugin.json        Agent Plugins manifest (OpenAI UI under extensions.com.openai)
plugins/agent-kit/mcp.json           Agent Plugins MCP connection
plugins/agent-kit/skills/            Agent Skills
plugins/agent-kit/.claude-plugin/    Claude Code manifest
plugins/agent-kit/.cursor-plugin/    Cursor manifest, with adapters/cursor/mcp.json
scripts/                             Installer, updater, validation, and release tools
```

The bundle includes the remote MCP connection and four skills for server operations, schedules, file uploads and Minecraft performance analysis. The `spark-analysis` skill covers capturing a profile and interpreting spark links or server files with `analyze_spark_profile`.

## Uploading files

The `upload-files` skill ships `scripts/upload.mjs`, a dependency-free resumable uploader for Node 20 or newer. The agent gets a 15-minute signed URL from the MCP tool `get_file_upload_url` and runs:

```sh
node scripts/upload.mjs '<url>' plugin.jar world-folder
```

Uploads go straight to the server's node in chunks. If the URL expires or the connection drops, rerunning the same command with a fresh URL skips finished files and continues partial ones from the offset the node already committed.

## Authentication

The MCP connection uses OAuth implemented by the Server Agent extension on `mgr.bisquit.host`. Your agent opens the normal panel sign-in and a Server Agent consent screen, then stores its own short-lived access token and rotating refresh token. Tokens are valid only for this MCP resource. No panel API key needs to be copied into agent configuration, and `my.bisquit.host` is not part of this flow.

The MCP endpoint is fixed and cannot be overridden:

```text
https://mgr.bisquit.host/api/client/extensions/dev.yolki.serveragent/mcp
```

## Install and update

### Interactive installer

With Node 20.12 or newer, run the package without arguments and choose your client.

```sh
npx --yes @bisquit-host/agent-kit@latest
```

The picker preselects the clients it detects on this machine and accepts more than one at a time. It shows a summary before writing anything, so the run can still be cancelled. After installation it offers to start the client's OAuth flow when the client supports that from its CLI.

### CLI reference

```text
bisquit-agent-kit install [clients...]   Install the MCP connection and skills (alias: add)
bisquit-agent-kit update [clients...]    Update an existing installation (alias: upgrade)
bisquit-agent-kit list                   Show bundled skills and what is installed (alias: ls)
bisquit-agent-kit doctor                 Check the MCP OAuth discovery chain
```

Clients are `codex`, `claude`, `cursor`, `opencode`, and `generic`. Pass several at once, or `--all`.

```text
-a, --agent <client>   Add a client, repeatable
    --all              Every supported client
    --auth             Start the client OAuth flow after installing
    --force            Replace locally modified skill files
-y, --yes              Skip confirmation prompts
    --json             Machine-readable output for list
```

For scripted installation, use the client-specific commands below.

### Codex

Add the GitHub marketplace and install the plugin:

```sh
codex plugin marketplace add Bisquit-Host/agent-kit
codex plugin add agent-kit@bisquit
codex mcp login bisquit
```

Or use the Agent Kit CLI:

```sh
npx --yes @bisquit-host/agent-kit@latest install codex --auth
```

Update the marketplace snapshot and reinstall the current plugin version:

```sh
codex plugin marketplace upgrade bisquit
codex plugin add agent-kit@bisquit
```

Start a new Codex session after installing or updating. If version 0.2.0 only showed part of the tool list, upgrading to 0.2.1 or later restores the full catalog. The plugin keeps the `bisquit` connection name and uses the same OAuth login.

### Claude Code

```sh
claude plugin marketplace add Bisquit-Host/agent-kit
claude plugin install agent-kit@bisquit
```

Or use the Agent Kit CLI:

```sh
npx --yes @bisquit-host/agent-kit@latest install claude --auth
```

Start Claude Code, run `/mcp`, select `bisquit`, and authenticate when prompted. The interactive Agent Kit installer can launch Claude Code for this step.

Update and reload without restarting Claude Code:

```sh
claude plugin update agent-kit@bisquit
```

Then run `/reload-plugins` in the active Claude Code session. Marketplace auto-update can also be enabled in Claude's plugin manager.

### Cursor

Install the global MCP configuration and shared skills:

```sh
npx --yes @bisquit-host/agent-kit@latest install cursor --auth
```

The installer safely merges `bisquit` into `~/.cursor/mcp.json` and preserves other MCP servers and JSONC comments.

Alternatively, import `https://github.com/Bisquit-Host/agent-kit` as a team marketplace, or install `agent-kit` from the public Cursor Marketplace after it is submitted. The marketplace manifest is at `.cursor-plugin/marketplace.json`.

Without `--auth`, authenticate later from Cursor's MCP settings or run:

```sh
cursor-agent mcp login bisquit
```

### OpenCode

The npm installer safely merges the fixed MCP connection into the global OpenCode JSON or JSONC configuration and installs the shared skills:

```sh
npx --yes @bisquit-host/agent-kit@latest install opencode
opencode mcp auth bisquit
```

The equivalent one-command scripted installation is:

```sh
npx --yes @bisquit-host/agent-kit@latest install opencode --auth
```

OpenCode will start its OAuth sign-in flow when the Bisquit MCP server is first connected or used.

Update with:

```sh
npx --yes @bisquit-host/agent-kit@latest update opencode
```

The installer preserves unrelated configuration and JSONC comments. It refuses to overwrite locally modified skill files unless `--force` is explicitly passed.

### Generic Agent Skills clients

Install or update the skills under `~/.agents/skills`:

```sh
npx --yes @bisquit-host/agent-kit@latest install generic
npx --yes @bisquit-host/agent-kit@latest update generic
```

Configure the client separately with the fixed Streamable HTTP endpoint. The client must support MCP OAuth authorization code flow with PKCE and dynamic client registration.

## Diagnostics

Check the unauthenticated challenge, protected-resource metadata, authorization-server discovery, dynamic registration advertisement, and PKCE support:

```sh
npx --yes @bisquit-host/agent-kit@latest doctor
```

Show which bundled skills are current, outdated, locally modified or missing.

```sh
npx --yes @bisquit-host/agent-kit@latest list
npx --yes @bisquit-host/agent-kit@latest list --json
```

The installer records managed skill hashes in `~/.local/share/bisquit-agent-kit/state.json`. This lets updates distinguish an installed version from local user changes. Codex and Claude Code are tracked by their own plugin marketplaces instead, so `list` does not report them.

## Local development

Keep the Codex marketplace pointed at `./plugins`. Codex 0.177.4 applies a [64,000-byte budget](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/mcp_tool_exposure.rs#L215-L237) to tools from portable Agent Plugins. A root `plugin.json` takes precedence over the [Codex compatibility manifest](https://developers.openai.com/plugins/build/plugins). The separate root lets Codex load the shared `agent-kit/mcp.json` and `agent-kit/skills/` through its native manifest.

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
npm test
npm pack --dry-run
```

## Release

Set one version across npm and every plugin manifest:

```sh
npm run version:set -- 0.3.0
npm run check
npm test
```

Commit that change, tag it as `v0.3.0`, push the tag, and publish `@bisquit-host/agent-kit` to npm. Native marketplaces update from the Git repository. OpenCode and generic clients receive the same release through npm.

## License

MIT. See [LICENSE](LICENSE).
