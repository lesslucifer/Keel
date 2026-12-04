# Profile sonnet: the review session

Claude on Sonnet at medium, on Claude's own login (no settings file).

Use it for every review session (`--review`, the owner's ruling of 2026-12-02): it runs preflight, the
verifiers on the finder session's list, the verdict and the cr note, and a fix-PASS or the cap's WAIVED
note. Write the cr note as one bare `keel notes write cr …` command, its JSON values on the line, never a
heredoc, `$(...)`, a cd or a redirect: its two allow rules cover only that shape. Its finders run on opengo, in their own session, before it (`--review --candidates <finder>`).

Do not use it for builds, plans, fixes or independent reads: those keep their own profiles.
