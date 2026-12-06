## Done when
The check passes: the repo's homepage is an absolute URL that answers 200.

## Make what is missing
Use the live site, demo or docs URL, else `https://github.com/<owner>/<repo>#readme`. Check it answers with `curl -sI`, then set it with `gh repo edit --homepage`. It's a repo setting: set it directly and mention it in the PR body.
- Take the live URL from `package.json` `homepage`, README links or deploy config.

## Hand off only when
`gh` has no admin rights on the repo: say so in the PR body with the URL to set.

## Don't
- Don't set a URL you haven't seen answer; report a dead demo instead of linking it.
