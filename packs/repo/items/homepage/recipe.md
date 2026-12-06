## Done when
The check passes: the repo's homepage is an absolute URL to the live thing (not a placeholder domain, a local address or the repo itself) that answers 200.

## Make what is missing
Use the live site, demo or docs URL. A repo with none of them (a library, a tool) points at its package page (npm, PyPI) or its docs; the repo itself is no homepage. Check it answers with `curl -sI`, then set it with `gh repo edit --homepage`. It's a repo setting: set it directly and mention it in the PR body.
- Take the live URL from `package.json` `homepage`, README links or deploy config.

## Hand off only when
`gh` has no admin rights on the repo: say so in the PR body with the URL to set.

## Owning layer
- **Person / GitHub setting:** the repo's homepage, set with `gh repo edit --homepage`.
- **Infra:** a dead live site is fixed where it is hosted, not by pointing the homepage elsewhere.

## Forbidden shortcuts
- `https://example.com` or any other placeholder domain that answers 200.
- The repo's own github.com URL when something is deployed: then the homepage is the live site. (A library or tool with nothing deployed may point at its README.)
- `localhost` or another local address.

## Don't
- Don't set a URL you haven't seen answer; report a dead demo instead of linking it.
