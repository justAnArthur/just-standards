## Done when
The check passes on the PR's preview: an OpenAPI description of the API is served as JSON or YAML, the docs link it, and `/openapi.json` or `/.well-known/api-catalog` leads to it; each operation says what it does, and each that can be called wrongly names an error answer.

## Make what is missing
- Make it from the code that answers: the framework's own generator, or the schemas that validate the requests. A hand-written copy goes stale.
- Describe what outsiders may call, and leave internal and admin routes out.
- Give each operation a `summary`, an `operationId` of its own, its parameters, and its `4xx` answers with their schema.

## Stacks
- **Next.js:** a route handler `app/openapi.json/route.ts` that builds the document from the zod schemas (`z.toJSONSchema`).
- **Payload:** describe the site's own endpoints, not the whole admin API.
- **FastAPI, NestJS and others:** the built-in document, with its internal routes left out.

## Hand off only when
The API isn't meant for outsiders: then the link that offers it goes, which is the owner's decision.

## Owning layer
- **Site:** the API's own code and the route that serves its description.

## Forbidden shortcuts
- A description with no operations, or one that the API doesn't match.
- An error answer named for the check that the API never gives.
- Removing the link to the docs to make the check not apply.
