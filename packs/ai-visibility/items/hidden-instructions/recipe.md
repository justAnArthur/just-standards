## Done when
The check passes on the PR's preview: no crawled page carries text that its visitors don't see and that orders an AI about.

## Make what is missing
- Find where it comes from first: the template, a CMS field, a plugin, a third party's snippet, a visitor's comment.
- **If nobody on the team wrote it, treat it as a break-in:** say so at the top of the PR, look for other changes from the same time, and hand that part to a person.
- Delete the text. What is true and useful in it can be said on the page, where visitors read it.

## Stacks
- **Payload / WordPress:** search the content and its revisions for the quoted words; clean what users may enter as HTML.

## Hand off only when
The text comes back or its source isn't in the repo: a person must look at who can change the site.

## Owning layer
- **Site or CMS content:** wherever the text is.
- **Person:** the investigation, when nobody wrote it.

## Forbidden shortcuts
- Hiding it another way: a stylesheet, a script, another wording or language.
- Serving it to some visitors only.
- Making it visible in a corner to satisfy the check.

## Don't
- Don't remove honest notes to agents, such as where the Markdown version is, or text for screen readers.
