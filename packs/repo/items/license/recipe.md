## Done when
The check passes on the default branch after the PR merges, and the license is the one the business context names, with the README's License section matching it:
- **Public repo:** GitHub detects a license (an SPDX id, not `NOASSERTION` or `OTHER`).
- **Private repo:** either that, or a proprietary `LICENSE` (or `LICENSE.md`, `LICENSE.txt`, `COPYING`) at the root that reserves all rights and names the holder and year.

## Make what is missing
Add the license the business context names, with the copyright holder from the business context and the year the repo was created. Add a License section to the README.
- **Public repo:** pick an SPDX license and use its full standard text from choosealicense.com.
- **Private client or company repo:** a proprietary license is fine: `Copyright (c) <year> <holder>`, then a line reserving all rights ("All rights reserved. Proprietary and confidential; no use, copying or distribution without the holder's written permission.").
- If `package.json` names a license, it must match.
- If the business adopts a house license policy (such as `repo-standard`'s tiers), follow it.

## Hand off only when
- The business context names no license: the owner picks one.
- Other people wrote part of the code (contributors besides the owner, named co-authors, code copied from another repo): the owner decides; list who in the PR.

## Owning layer
- **The repo:** its `LICENSE` file: the text from choosealicense.com, or for a private repo the holder's proprietary notice.
- **Person:** which license, and who holds the copyright, is the owner's decision from the business context.

## Forbidden shortcuts
- On a public repo, a custom or proprietary `LICENSE` that GitHub reads as `NOASSERTION` or `OTHER`.
- An empty `LICENSE`, or a template with its blanks left in (`<year>`, `[fullname]`, `YOUR NAME`), or "All rights reserved" with no holder.
- Making a public repo private to dodge the open-source license.
- A license chosen without the business context naming it.
- A `license` field in `package.json` with no `LICENSE` file behind it.

## Don't
- Don't replace an existing license; if it contradicts `package.json`, report it.
- Don't license material written by others as the owner's.
