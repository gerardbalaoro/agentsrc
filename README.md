# agentsrc

Keep your agent skills and MCP servers in one configuration file.

## Supported Agents

| Agent       | Skills | MCP Servers | Usage |
| ----------- | ------ | ----------- | ----- |
| Claude Code | ✅     | ✅          | ✅    |
| Codex       | ✅     | ✅          | ✅    |
| OpenCode v2 | ✅     | ✅          | ✅    |
| Antigravity | ✅     | ✅          | ✅    |
| Pi          | ✅     | ✅          | ❌    |
| oh-my-pi    | ✅     | ✅          | ✅    |

## Installation

Install with npm (Node 24 or later):

```bash
npm install -g agentsrc
```

Or install a standalone binary with [mise](https://mise.jdx.dev):

```bash
mise use -g github:gerardsoftware/agentsrc
```

Both provide the `arc` command.

## Quick Start

Run these commands from your project directory and follow the prompts:

```bash
arc init
arc skills add vercel-labs/agent-skills
arc mcp add npm:@upstash/context7-mcp
```

The selected skills and Context7 MCP server are now installed for your coding agents.

## Interactive Mode

Add `-i` to `list`, `update`, or `remove` to work from a list instead of typing names:

```bash
arc skills list -i
arc skills update -i
arc mcp remove -i
```

Type to filter by name or description. `update -i` and `remove -i` let you check several entries
with Space. `list -i` shows an entry's details; from there, press `e` to edit it, `o` to show it in
your file manager, `u` to update it, or `d` to remove it. Press Escape to go back or quit.

## Configuration

The configuration file lives in `.agents/agents.toml`, and typically looks like:

```toml
agents = ["claude-code", "codex", "opencode"]

[skills]
web-design-guidelines = "vercel-labs/agent-skills"

[mcp.context7]
package = "npm:@upstash/context7-mcp"
```

Use `extends` to share configuration from local files or URLs. See the
[configuration overview](docs/configuration.md) for scope, agent selection, and inheritance.

### Local Configuration

Use `--local` to keep skills and MCP servers private to your checkout. agentsrc writes them to
`.agents/agents.local.toml` and keeps their files out of Git:

```bash
arc skills add vercel-labs/agent-skills --local
arc sync
```

`arc sync` applies the shared and local manifests. See
[local configuration](docs/configuration.md#local-configuration).

### Global Scope

Use the `-g` flag to manage `~/.agents/agents.toml` and install skills and servers for use across
projects:

```bash
arc init -g
arc skills add vercel-labs/agent-skills -g
arc sync -g
```

Project and global configuration are managed separately. Project configuration does not
automatically inherit global configuration.

## Common Commands

| Task   | Skills                         | MCP Servers                              |
| ------ | ------------------------------ | ---------------------------------------- |
| Add    | `arc skills add <source>`      | [`arc mcp add`](docs/mcp.md#add-servers) |
| List   | `arc skills list`              | `arc mcp list`                           |
| Update | `arc skills update [names...]` | `arc mcp update [names...]`              |
| Remove | `arc skills remove <names...>` | `arc mcp remove <names...>`              |

You can also check subscription allowances for your signed-in accounts:

```bash
arc usage
```

See [account limits](docs/account-limits.md) for account support and banked resets.

## Documentation

- [Configuration](docs/configuration.md): manifest structure, scope, agent selection, sharing, and
  CI.
- [Skills](docs/skills.md): imports, sources, configuration, commands, and Vercel Skills CLI
  compatibility.
- [MCP servers](docs/mcp.md): imports, configuration, authentication, commands, and agent
  compatibility.
- [Account limits](docs/account-limits.md): allowances, authentication, and reset claims.
- [Contributing](CONTRIBUTING.md): development and releases.

Run `arc --help` or `arc <command> --help` for command options.

## License

[AGPL-3.0](LICENSE).
