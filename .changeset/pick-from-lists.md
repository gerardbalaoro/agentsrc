---
"agentsrc": minor
---

Choose skills and MCP servers from a list. Add `-i` to `list`, `update`, or `remove`:

- `arc skills update -i` and `arc mcp update -i` update only the entries you check.
- `arc skills remove -i` and `arc mcp remove -i` remove the entries you check after you confirm.
  Running `remove` with no names in a terminal shows the same list.
- `arc skills list -i` shows each skill's description, and can open it in your editor or file
  manager. `arc mcp list -i` opens the manifest that declares a server.
