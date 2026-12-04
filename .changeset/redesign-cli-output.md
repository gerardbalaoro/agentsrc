---
"agentsrc": minor
---

Redesign the command output. `init`, `sync`, and the skill and MCP change commands now show their
steps in a frame, group the results in one box per kind of change, and end with next steps.
`skills list` and `mcp list` show each item with labelled fields, and agents appear by name, such as
Claude Code. Output stays readable in narrow terminals.

`arc usage` shows one box per agent, and `arc usage reset` keeps your answers and the request ID in
the frame. Resets have readable names, such as "5h reset". The `--json` output is unchanged.
