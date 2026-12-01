---
"agentsrc": minor
---

Add a local manifest, `.agents/agents.local.toml`, for skills and MCP servers that stay private to
one checkout. Use `--local` (`-l`) with `add`, `update`, `remove`, and `install <source>`.
`arc sync`, `list`, and `install` without a source cover both manifests. agentsrc keeps local files
out of Git through `.git/info/exclude`.

`arc skills add -l` now means `--local`. Use `--list` to list the skills in a source.
