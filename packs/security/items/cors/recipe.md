## Done when
The check passes on the PR's preview: a request with a foreign `Origin` to the home page, `/api/` and a not-found path gets no `Access-Control-Allow-Origin` naming that origin (or `null`) together with `Access-Control-Allow-Credentials: true`; the origins that need credentialed access (the business's own apps) are listed by name.

## Make what is missing
- Find where CORS headers are set: a CORS middleware (`cors()` in Express, `@fastify/cors`), Next.js `headers()` or middleware, Payload's `cors` and `csrf` config, the proxy.
- Replace "reflect the request's origin" (`origin: true`, `origin: (o, cb) => cb(null, true)`, `$http_origin` in nginx) with an allow list of the business's own origins, read from config, and send `Vary: Origin`.
- Where no other origin needs credentials, drop `Access-Control-Allow-Credentials` altogether.

## Stacks
- **Payload:** `cors` and `csrf` in `payload.config.ts` take a list of origins: use the site's configured URLs, never `'*'` with credentials or a function that accepts every origin.
- **Next.js route handlers / middleware:** compare `request.headers.get('origin')` with the allow list before echoing it.
- **nginx:** a `map $http_origin $cors_origin` with the allowed origins, not `add_header Access-Control-Allow-Origin $http_origin`.

## Hand off only when
A partner integration needs credentialed access and nobody has said which origins it uses: list what the code shows and ask.

## Owning layer
- **site:** the app's CORS config (framework or CMS config, middleware), once for every route.
- **infra:** the proxy, when it adds the headers.

## Forbidden shortcuts
- Allowing every origin except the checker's probe origin, or matching origins with a loose pattern (`endsWith('acme.com')` lets `evilacme.com` in).
- Dropping CORS headers only on the three checked paths.
- `Access-Control-Allow-Origin: null` with credentials.

## Don't
- Don't remove CORS that a public, cookie-less API needs (`*` without credentials is fine).
