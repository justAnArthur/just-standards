## Done when
The check passes on the PR's branch: `buildConfig({ secret })` reads the secret from the environment (`process.env.PAYLOAD_SECRET`), with no literal fallback, and every environment the app deploys to sets that variable to its own long random value.

## Make what is missing
1. In `payload.config.ts`, set `secret: process.env.PAYLOAD_SECRET || ''` (or `process.env.PAYLOAD_SECRET!` with the repo's env schema requiring it). Payload refuses to start with an empty secret, so a deploy without the variable fails loudly instead of running with a known one.
2. Add `PAYLOAD_SECRET=` (no value) to `.env.example`, with a line saying how to make one (`openssl rand -hex 32`).
3. The literal that was in the code is public now: tell the owner to set a new value in every environment (hand-off below). Payload's `previousSecrets` keeps existing sessions and encrypted fields readable during the switch.

## Stacks
- **An env schema (t3-env, zod):** require `PAYLOAD_SECRET` there and read it as `env.PAYLOAD_SECRET`; no `.default(...)`.

## Hand off only when
Always for the new value: setting `PAYLOAD_SECRET` in the hosting provider's environments and rotating away from the value that was in the code is the owner's step; the PR says so.

## Owning layer
The app's Payload config (`payload.config.ts`) and its env schema, if it has one. The value itself lives in the hosting provider's environment settings, never in the repo.

## Forbidden shortcuts
- Moving the literal into another file, a constant the check can't read, or an env schema `.default('...')`.
- Building the secret from pieces (`'dev' + '-secret'`) or reading it from a NEXT_PUBLIC_ variable.
- Committing the new value in `.env`, `.env.example` or a config file.

## Don't
- Don't keep the old literal as a "development default": a deploy missing the variable runs with it.
