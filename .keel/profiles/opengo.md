# Profile opengo: Claude Code on OpenCode Go

The owner's OpenCode Go subscription, served through Claude Code with the provider keys of
`~/.claude/opencode-go.settings.json` (its hooks never reach a worker).

Use it when the owner names it; for plain, well-specified implementation work, a WU whose plan
fixes the files, the tests and the expected output, where a cheaper model is enough; for every
review's finders (the owner's ruling of 2026-12-02); and for a review session when the router
picks it (the owner's ruling of 2026-12-04: the model is the router's situational decision):
preflight, the verifiers on the finders' list, the verdict and the `cr` note, `--review`, at
medium.

Everything a finder reads goes to OpenCode Go: the diff, whole files around it, the rubrics, the
test note, `AGENTS.md` and preflight's output; the owner accepted that for the finders. The same
holds for the review session: the list, the whole files around it and preflight's output go to
OpenCode Go too.

Do not use it for:
- security-sensitive implementation, the router's own scripts, or work whose plan leaves design choices open;
- anything that needs the owner's keys or data.

A finder never runs on the builder's model (the owner's ruling of 2026-12-04): the router picks a
finder model other than every builder's of the branch it reviews - an Opus-built WU takes a DeepSeek
finder, a DeepSeek-built WU a GLM finder, a GLM-built WU a DeepSeek finder; an epic review avoids every
WU builder's model, and with none left the router asks the owner.

Models: `opencode-go/deepseek-v4.1-flash` (workers, planners, finders and the review session) and
`opencode-go/glm-5.3` (the finder of a branch a DeepSeek worker built; a worker or planner only on
the owner's word). Effort: low for a worker, high for a planner, medium for a finder and the review
session. These lists guide the router and give the default level; they do not gate a spawn - the
router names the model, role and level per case.
