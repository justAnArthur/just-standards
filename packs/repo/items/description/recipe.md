## Done when
The check passes: the GitHub description is one line of 20–100 characters that says what the repo is, with no trailing period.

## Make what is missing
Write it from the README and the code, and set it with `gh repo edit --description`. It's a repo setting, not a file: set it directly and mention it in the PR body.
- For a fork, say what the fork is for.

## Hand off only when
`gh` has no admin rights on the repo: say so in the PR body with the description to set.

## Don't
- Don't repeat the repo name or start with "A repo for".
