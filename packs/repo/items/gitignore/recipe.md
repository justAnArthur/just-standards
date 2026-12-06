## Done when
The check passes on the default branch after the PR merges: `.gitignore` exists and covers the main language's build output, `.env` files, dependency folders (`node_modules/`), and editor and OS files (`.idea/`, `.DS_Store`), and none of those are tracked any more.

## Make what is missing
Start from the github/gitignore template for the main language, add `.env*` with `!.env.example`, `.idea/`, `.DS_Store` and `node_modules/`, and untrack what is now ignored with `git rm -r --cached <path>`.

## Hand off only when
Never: the template and the untracking are all in the repo.

## Don't
- Don't untrack deliverables that belong in the repo (documents, data files a build reads).
- Don't ignore lockfiles.
