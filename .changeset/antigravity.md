---
"agentsrc": minor
---

Add Antigravity support with the agent ID `antigravity`. It covers the Antigravity app, IDE, and
CLI, which share one configuration. agentsrc writes MCP servers to `.agents/mcp_config.json` in a
project and to `~/.gemini/config/mcp_config.json` globally. Project skills are read from
`.agents/skills`; global skills are linked into `~/.gemini/config/skills`. `arc usage antigravity`,
or `arc usage agy`, shows the weekly and 5-hour limits of each model group, read from
`agy usage --json`.

`arc usage` no longer shows "Reset unknown" for a limit with no reset time.
