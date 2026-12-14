## Done when
The check passes: the public repo, or its owner's default `.github` repo, has a `SECURITY.md` (in `.github/`, the root or `docs/`) that says how to report a vulnerability privately, and the way it names works.

## Make what is missing
1. Ask the owner how they want reports: GitHub's private vulnerability reporting (Settings → Code security → Private vulnerability reporting, the simplest) or an address they read.
2. Write `.github/SECURITY.md`: how to report (that channel, never a public issue), what to include (affected version, steps, impact), when they will answer, and which versions get fixes.
3. An owner with many public repos puts it once in their `.github` repo instead: it applies to every repo without its own.

## Hand off only when
The owner hasn't chosen a channel: switching on private vulnerability reporting or naming an inbox is theirs.

## Owning layer
The repo's own `.github/SECURITY.md`, or the owner's default `.github` repository for all their repos. Not the README.

## Forbidden shortcuts
- A SECURITY.md that only says "we take security seriously", or a template with its blanks (`[your email]`) left in.
- An address nobody reads, or a link to the public issue tracker.

## Don't
- Don't invent an address: ask, or use GitHub's private vulnerability reporting.
