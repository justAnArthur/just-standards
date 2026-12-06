## Done when
The check passes on the PR's branch: `README.md` has at least 400 characters of prose (code, badges and markup don't count) under at least two section headings, written from the code, naming the repo's own scripts and no others, with none of a template's boilerplate (`create-next-app`, "bootstrapped with"…), and every claim in it is true of the code.

## Make what is missing
Read the manifest, entry points, scripts, `.env.example`, workflows and deploy config before writing a line. Then write, in this order: what it is (one paragraph), how to run it (install, dev, build, test, with the real commands), how it is deployed, and where to change what.
- Keep real content that is already there: an English summary on top, the original below its heading.
- The live URL comes from `package.json` `homepage`, README links or deploy config, never a guess.
- If the business adopts a README house style (such as `repo-standard`), follow it.

## Hand off only when
Never: the README is written from the code.

## Owning layer
- **The repo:** its root `README.md` (or `.github/README.md`), written from its own manifest, scripts and deploy config.
- **Person:** facts the code can't show (who owns it, the license holder) come from the business context, not from invention.

## Forbidden shortcuts
- Padding to the length with a repeated paragraph, one character over and over, or lorem ipsum.
- Length from badges, images, HTML or code blocks instead of prose.
- Commands the repo doesn't have (`npm run start:prod` with no such script), or a README that names none of its scripts.
- A template's README (`create-next-app`, "bootstrapped with") left in place.
- Headings with nothing true under them.

## Don't
- Don't describe what the title or the assignment promises when the code does something else: say what the code does.
- Don't add badges for things that aren't true (a CI badge with no CI, coverage nobody measures).
