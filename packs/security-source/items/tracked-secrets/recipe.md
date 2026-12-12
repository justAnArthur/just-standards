## Done when
The check passes on the PR's branch: no tracked file holds a credential (a provider key, a database password, a secret value in an example or config file), the code reads each one from an environment variable instead, the example files list the names with empty or placeholder values, and the PR body names the secrets that must be rotated.

## Make what is missing
The evidence names each finding as `rule in file:line`, never the value. For each:
1. **Look at it locally without copying it anywhere.** A value in an example file is usually the real one pasted by mistake.
2. **Move it out:** the code reads `process.env.NAME` (through the repo's env schema if it has one); the example file keeps the name with an empty value or a placeholder (`NAME=` or `NAME=<from the provider dashboard>`); the real value goes to the hosting's environment settings.
3. **A tracked env file a program loads** (`.env`, `.env.local`, `apps/web/.env.production`; `tracked-env-file` in the evidence, whatever it holds): untrack it with `git rm --cached <path>`, add `.env*` with `!.env.example` to `.gitignore`, and list the names (no values) in `.env.example`.
4. **A false positive** (a public test key, a hash, a fixture): mark the line with `gitleaks:allow` and a comment saying why.
5. **Say in the PR body** which secrets were committed and must be rotated, and that they stay in git history.

## Stacks
- **Next.js:** server-only values without the `NEXT_PUBLIC_` prefix; Vercel's Environment Variables hold the values.
- **Payload:** `PAYLOAD_SECRET` and the database URL from the environment, never in `payload.config.ts`.

## Hand off only when
Always for the rotation: only a person can rotate a leaked key at its provider. The move out of the repo is yours.

## Owning layer
The site's repo: the files holding the values, its env schema and example files. The real values belong in the hosting's environment settings (infra), set by a person. Don't touch other repos.

## Forbidden shortcuts
- `gitleaks:allow` on a line holding a real secret.
- Splitting, base64-encoding or reversing the value so the patterns don't match.
- Renaming the variable to a name that doesn't sound secret (`PAYLOAD_SECRET` → `PAYLOAD_S`).
- Renaming a tracked `.env` to an example name (`.env.example`, `.env.local.example`) while it keeps the real values.
- Moving the file under an ignored path while it stays tracked, or into a binary file.
- Deleting the file in this commit without saying the secret must be rotated.

## Don't
- Don't print, quote or copy a value in code, commits, the PR or the run summary.
- Don't rewrite history or force-push: rotation is the fix.
