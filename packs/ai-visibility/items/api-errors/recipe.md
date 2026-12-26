## Done when
The check passes on the PR's preview: a read of something that doesn't exist answers 404 (or another 4xx that is true) with a JSON body that says why.

## Make what is missing
- Answer errors in one place, so every route does it the same way: `application/problem+json` with `type`, `title`, `status` and `detail` (RFC 9457), or the form the API already uses.
- Check the id before the database is asked: one of the wrong form is a 400 or 404, not a crash.
- Describe the answer in the OpenAPI description.

## Stacks
- **Next.js:** each route handler returns the error itself; `notFound()` answers a web page.
- **Payload:** its endpoints throw `APIError`, which answers JSON.

## Hand off only when
The API is another company's product.

## Owning layer
- **Site:** the API's code.
- **Infra:** a gateway that replaces the API's errors with its own page.

## Forbidden shortcuts
- 200 with `{ "error": … }`.
- A stack trace or a query in the body.
- JSON for the checker's id alone.
