# Profile opengo: Claude Code on OpenCode Go

The owner's OpenCode Go subscription, served through Claude Code with the provider keys of
`~/.claude/opencode-go.settings.json` (its hooks never reach a worker).

Use it when the owner names it, or for plain, well-specified implementation work: a WU whose plan
fixes the files, the tests and the expected output, where a cheaper model is enough.

Do not use it for:
- a review: it gates a merge, and the code would go to a third party (the profile takes no review role);
- security-sensitive code, the router's own scripts, or work whose plan leaves design choices open;
- anything that needs the owner's keys or data.

Models: `opencode-go/glm-5.3` by default; `opencode-go/kimi-k3` or `opencode-go/deepseek-v4-pro` when the
owner names one. Effort: low for a worker, high for a planner.
