# The free anonymous scan

Anyone can scan a URL from the public checker page, without signing in. The engine's `standards scan <url> --json --stream` runs in
the execution layer's executor (Vercel Sandbox, or the fake off production), one Workflow per scan (`workflow.ts`). The result is the
frozen v1 contract (`apps/site/sample-result.json`, rules in `apps/site/sample-result.md`), kept for 30 days and readable only by its link.

## The API

All responses are JSON with `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`. Every
error is `{ "error": "<a sentence the page can show>" }`, plus `limit` on a 429.

**The link's token never goes in a path or a query**, which request logs keep beyond the 30 days. The result page keeps it in its URL's
fragment (`/scan#<id>`: a browser never sends the fragment to a server, nor in a `Referer`), reads it from `location.hash`, and sends it
to the API as `Authorization: Bearer <id>`.

### `POST /api/scans`: start a scan

```json
{ "url": "https://example.com" }
```

A URL without a scheme (`example.com`) is taken as `https://`.

| Status | Body | When |
| --- | --- | --- |
| 202 | `{ "id", "state": "queued", "status": "/api/scans/status", "result": "/api/scans/result" }` | Started. `id` is the link's token: put it in the result page's URL fragment (`/scan#<id>`) and nowhere else. |
| 400 | `{ "error" }` | No URL, not http(s), a user name or password in it, a host that doesn't resolve, or a private, loopback, link-local (cloud metadata), CGNAT or reserved address. |
| 413 | `{ "error" }` | A body over 8 KB, however it is sent (it is read up to 8 KB). |
| 429 | `{ "error", "limit": "host" \| "client" \| "daily" }`, `Retry-After: <seconds>` | A limit is reached (below). |
| 503 | `{ "error" }` | Scans can't start: the database (limits, AI budget) can't be read or written, the workflow didn't start, or the deployment isn't set up for scans. |

### `GET /api/scans/status` with `Authorization: Bearer <id>`: where it is

Poll it every 2 seconds or so until `state` is `done` or `failed`.

```json
{
  "state": "queued | running | done | failed",
  "url": "https://example.com/",
  "created_at": "2026-12-14T10:00:00.000Z",
  "expires_at": "2027-01-13T10:00:00.000Z",
  "landed": [{ "item": "found/sitemap", "state": "met" }],
  "error": "only when failed: a sentence"
}
```

`landed` grows as results come in, in the order they land (fastest checks first). Its `state` is the contract's word (`met`, `not_met`,
`manual`, `couldnt_measure`), or `na` for an item that doesn't apply. 404 without a token, or for one that is unknown, malformed or past its
30 days.

### `GET /api/scans/result` with `Authorization: Bearer <id>`: the result

| Status | Body |
| --- | --- |
| 200 | Exactly the v1 result contract: the keys, their order and types of `sample-result.json`. |
| 202 | `{ "state": "queued" \| "running" }`, `Retry-After: 2` |
| 404 | `{ "error" }`: no token, or one unknown, malformed or expired. |
| 422 | `{ "state": "failed", "error" }` |

A result carries no `fix_prompt` for met findings, may have `manual` and `couldnt_measure` findings (the sample has none), and AI-judged
items show as `couldnt_measure` with the evidence "AI checks paused today…" while the AI budget is spent.

## The guards

Each fails closed: when it can't decide, the scan is refused, never let through.

- **Private addresses.** The URL is resolved before anything is counted or stored, and refused when any of its addresses is private,
  loopback, link-local (169.254.169.254, the cloud metadata service), CGNAT, unspecified or reserved: the engine's guard
  (`engine/core/guard`). The engine applies it again in the sandbox to every request, redirect hop and browser request, and the sandbox's
  network policy denies those ranges too. Production and every Vercel deployment refuse every scan while the guard is switched off (`STANDARDS_PRIVATE_HOSTS=*`).
- **Limits**, stored in the database (`scan_limit`), so they hold across instances. A scan takes one from each in one transaction, or none:
  - per target, whoever asks: `SCAN_PER_HOST` (1) per `SCAN_HOST_WINDOW_MIN` (15) minutes. A target is the registrable domain by
    the public suffix list (`tldts`, its private part included): `shop.example.co.uk` and `blog.example.co.uk` are one target,
    `alice.github.io` and `bob.github.io` two; an IP literal is its own;
  - per server, whoever asks: `SCAN_PER_ADDRESS` (10) in the same window, counted by the address the target resolves to (an IPv6
    one by its /64), so aliases and IP literals of one server share it. It is higher than the per-target limit because a CDN
    serves many sites from one address;
  - per client: `SCAN_PER_CLIENT` (5) per `SCAN_CLIENT_WINDOW_MIN` (60) minutes, counted by an HMAC of the address under
    `SCAN_LIMIT_SECRET`, never the address; an IPv6 client by its /64. The address comes only from a trusted source: on Vercel
    `x-real-ip`, which Vercel sets; self-hosted, the header `SCAN_CLIENT_IP_HEADER` names, set by your proxy. Production with neither refuses;
  - in all: `SCAN_DAILY_CAP` (500) a day (UTC).

  Windows are fixed (they start on the hour, the quarter hour, at UTC midnight), not sliding.
- **The AI budget.** `SCAN_AI_DAILY_USD` a day (UTC), shared through the database (`scan_ai_day`). Each scan reserves
  `SCAN_AI_PER_SCAN_USD` (0.10) of what is left when it starts, under a row lock, and the engine in the sandbox gets that as a budget
  for its run alone (`STANDARDS_AI_RUN_USD`, no date): each judge call holds its share (`STANDARDS_AI_CALL_USD`, 0.02) before it starts,
  so calls at once can't overshoot it. With less than a share left, or no budget set, the scan runs with its AI-judged items paused. When it ends,
  what it spent (the results' `cost_usd`) is counted and the reservation given back; a scan that ran and failed is charged at least
  its reservation, one that never started nothing. Each new scan first fails the scans whose workflow is gone and settles them, so a lost
  scan's share comes back then, not at the nightly cleanup. A ledger that can't be read refuses the scan. The judge signs in with `ANTHROPIC_API_KEY` only, never a subscription token.
- **Deployments.** Without `SCAN_LIMIT_SECRET` every scan is refused. A preview that shares production's database
  (no `PREVIEW_DB_BRANCHED=1`) refuses every scan, so previews never write to production's data.

## What is kept

`anonymous_scan` keeps the URL and its host, the state, each landed item with its state, the contract (checked strictly: a key it doesn't
have refuses the result) and the AI spend. Not who asked. The row's id is the SHA-256 of the link's token; the token itself is never stored.

`GET /api/cron/scans` (Vercel Cron, daily, `Authorization: Bearer <CRON_SECRET>`) deletes scans past their 30 days, fails scans whose
workflow is gone (20 minutes without finishing) and settles their AI reservation, and deletes limit windows over two days old and AI budget
days over 30. A link past its 30 days opens nothing even before the cleanup runs.

**What the logs keep**, outside the 30 days: Vercel's request logs (method, path, status, client address), which carry no token and no
scanned URL, since the token is in a header and the URL in the POST body. Our own lines name a scan by the first 12 characters of its id
(a hash of the token, which opens nothing) with the engine's exit code or why its workflow stopped (cut at 200 characters), or say that
the database refused, by its error code. Never the engine's output (it quotes the scanned site: its URL, its text, names on it), a
database error's values, or the client's address.

## Running it locally

`CHECK_EXECUTOR=fake` makes the scan up from the frozen sample, so the pages can be built without a sandbox. Set `SCAN_LIMIT_SECRET` in
`apps/web/.env.local` (`openssl rand -base64 32`), then:

```bash
curl -s localhost:3000/api/scans -H 'content-type: application/json' -d '{"url":"https://example.com"}'
```

```bash
curl -s localhost:3000/api/scans/status -H "authorization: Bearer <id>"
```
