## Done when
The check passes: the GitHub description is one line of 20–100 characters, three words at least, that says what the repo is, with no trailing period and no placeholder.

## Make what is missing
Write it from the README and the code, and set it with `gh repo edit --description`. It's a repo setting, not a file: set it directly and mention it in the PR body.
- For a fork, say what the fork is for.

## Hand off only when
`gh` has no admin rights on the repo: say so in the PR body with the description to set.

## Owning layer
- **Person / GitHub setting:** the repo's description, set with `gh repo edit --description`; nothing in the code changes.

## Forbidden shortcuts
- A placeholder that fits the length ("my first repo for testing", "test repo", lorem ipsum).
- The repo name, or one or two words padded with spaces.
- A trailing period removed from a sentence that still says nothing.

## Don't
- Don't repeat the repo name or start with "A repo for".
