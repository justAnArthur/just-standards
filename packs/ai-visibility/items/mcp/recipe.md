## Done when
The check passes on the PR's preview: the address the site gives for its MCP server answers a client (the current revision, or the `initialize` handshake), or asks for a sign-in with 401 and `WWW-Authenticate`; each tool has a name, a description that says when to use it, and an `inputSchema` of type `object`.

## Make what is missing
- Build it with the protocol's own SDK, which speaks both the current and the older revisions.
- Describe each tool for a reader who has only that text: what it does, what it returns, what it changes.
- Describe each field of the schema, and mark what is required.

## Hand off only when
The server is a hosted product whose tools are set in its dashboard.

## Owning layer
- **The server's code:** its answers and its tools.
- **Site:** the address in the catalog, `llms.txt` or a link.

## Forbidden shortcuts
- A description that repeats the name.
- An empty schema for a tool that takes something.
- Taking the address off the site while the server is still offered elsewhere.

## Don't
- Don't put orders to the assistant into a tool's description: it says what the tool does, and nothing about how to answer people.
