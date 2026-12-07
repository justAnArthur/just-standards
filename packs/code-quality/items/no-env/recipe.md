## Done when
The check passes on the default branch after the PR merges: no `.env` file is tracked anywhere in the repo (`.env`, `packages/web/.env`, `.env_<site>`, `.env.local`; `.env.example` and its kin are fine), `.gitignore` ignores them, and the PR body names the secrets that must be rotated.

## Make what is missing
Untrack each `.env` file with `git rm --cached <path>` and add `.env*` with `!.env.example` to `.gitignore`. Never print the values. Say in the PR body which secrets must be rotated, and that they stay in git history.
- If the code needs the variables, list their names (no values) in `.env.example` (`repo/env-example`).

## Hand off only when
Always for the rotation: only a person can rotate the leaked secrets at their providers, and rewriting history is the owner's call. The untracking itself is yours.

## Don't
- Don't print, quote or copy any value from the file, in code, commits or the PR.
- Don't rewrite history or force-push.
