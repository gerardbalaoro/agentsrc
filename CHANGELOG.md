# agentsrc

## 0.4.0

### Minor Changes

- aabbcdc: Guide users through `arc mcp add` when server details are missing in a terminal. Show
  separate examples for npm packages, remote URLs, and local commands in `arc mcp add --help`.
- 8ffc7d4: Add a local manifest, `.agents/agents.local.toml`, for skills and MCP servers that stay
  private to one checkout. Use `--local` (`-l`) with `add`, `update`, `remove`, and
  `install <source>`. `arc sync`, `list`, and `install` without a source cover both manifests.
  agentsrc keeps local files out of Git through `.git/info/exclude`.

  `arc skills add -l` now means `--local`. Use `--list` to list the skills in a source.

- 3339fde: Redesign the command output. `init`, `sync`, and the skill and MCP change commands now
  show their steps in a frame, group the results in one box per kind of change, and end with next
  steps. `skills list` and `mcp list` show each item with labelled fields, and agents appear by
  name, such as Claude Code. Output stays readable in narrow terminals.

  `arc usage` shows one box per agent, and `arc usage reset` keeps your answers and the request ID
  in the frame. Resets have readable names, such as "5h reset". The `--json` output is unchanged.

## 0.3.0

### Minor Changes

- 5e0ee29: Add `arc ui`, a keyboard-driven full-screen manager for project and global skills and MCP
  servers. Select entries across tabs, review combined plans, and apply batch updates, repairs,
  imports, and removals. Add skills from discovered sources and configure MCP servers through forms.

  Require Node.js 22 or later for npm installations.

## 0.2.0

### Minor Changes

- 0dcc74d: Add `arc usage` with account identity, subscription limits, and reset timing for Codex,
  Claude, and OpenCode Go. Support banked reset credits and claims for Codex and Claude.

## 0.1.0

### Minor Changes

- f4cd6f9: Add the `arc` CLI and npm alias `agentsrc`, with interactive project and global
  initialization and selective imports from existing harnesses. Add source development commands and
  standalone platform binaries to automated releases.

### Patch Changes

- 43a42cb: Provide `agents` and `agentsrc` aliases alongside `arc` in standalone archives and mise
  installations.
- 6f3c409: Reduce standalone executable size with ahead-of-time compilation and runtime trimming.
  Build and test release executables on native runners for all supported platforms.
