# Profile sonnet: a review session profile

Claude on Sonnet at medium, on Claude's own login (no settings file).

One review-session choice among the listed profiles. The router picks the review's model per case,
the owner's word first: since 2026-12-04 it picks opengo's DeepSeek for the verdict while usage is
short, and this profile stays listed for when the owner names it or the case fits.

A review session on it (`--review`) runs preflight, the verifiers on the finder session's list, the
verdict and the cr note, and a fix-PASS or the cap's WAIVED note. Write the cr note as one bare
`keel notes write cr …` command, its JSON values on the line, never a heredoc, `$(...)`, a cd or a
redirect: its two allow rules cover only that shape. Its finders run on opengo, in their own session,
before it (`--review --candidates <finder>`).

Do not use it for builds, plans, fixes or independent reads: those keep their own profiles.
