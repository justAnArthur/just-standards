# The waitlist

`POST /api/waitlist` stores a sign-up for the paid watch from the public waitlist page (`app/(site)/waitlist`). Nothing
sends an email: the launch email is sent by hand, from the table.

`waitlist_entry` keeps, per email (lower-cased, one row each): the website address if given, whose site it is if
answered, whether a founding spot was reserved (no payment is taken), the version of the consent wording shown
(`CONSENT_VERSION`, with `CONSENT_TEXT`) and when it was given, an HMAC of the client's address under
`SCAN_LIMIT_SECRET` (as the scan limits count it, never the address) and when the email was first added. A row is
written once: signing up again with the same email changes nothing stored (neither the answers nor the consent
record), and is answered exactly like the first time, so the page doesn't say whether an address was already on the
list.

## The API

The body is JSON (the page's script) or a form (`application/x-www-form-urlencoded`, without scripts), read up to
8 KB: `email`, `url`, `site` (`mine`, `client`, `prospect`, `built-by-someone-else`), `founding` (`1`),
`consent_version` (must be the current `CONSENT_VERSION`).

| Status | JSON body | Form post |
| --- | --- | --- |
| 201 | `{ "ok": true }` | 303 to `/waitlist?sent=1#wl-done` |
| 400 | `{ "error", "field" }` | 303 to `/waitlist?error=invalid` |
| 413 | `{ "error" }` | 303 to `/waitlist?error=too-large` |
| 429 | `{ "error", "limit": "client" }`, `Retry-After` | 303 to `/waitlist?error=limit` |
| 503 | `{ "error" }` | 303 to `/waitlist?error=unavailable` |

## The guards

Each fails closed, like the scan's: without `SCAN_LIMIT_SECRET`, on a preview that shares production's database (no
`PREVIEW_DB_BRANCHED=1`), for a request that doesn't say who asks (`x-real-ip` on Vercel, `SCAN_CLIENT_IP_HEADER`
self-hosted) or when the database can't be written, nothing is stored. A client may post `WAITLIST_PER_CLIENT` (5)
times per `WAITLIST_CLIENT_WINDOW_MIN` (60) minutes, counted in `scan_limit` under the kind `waitlist`. The route
takes one from the limit before it reads the body, so every post counts: oversized (413) and invalid (400) ones too.
