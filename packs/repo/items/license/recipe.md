## Done when
The check passes on the default branch after the PR merges: GitHub detects a license (an SPDX id, not `NOASSERTION`), it is the one the business context names, and the README's License section matches it.

## Make what is missing
Add the license the business context names, with the full standard text from choosealicense.com, the copyright holder from the business context, and the year the repo was created. Add a License section to the README.
- If `package.json` names a license, it must match.
- If the business adopts a house license policy (such as `repo-standard`'s tiers), follow it.

## Hand off only when
- The business context names no license: the owner picks one.
- Other people wrote part of the code (contributors besides the owner, named co-authors, code copied from another repo): the owner decides; list who in the PR.

## Don't
- Don't replace an existing license; if it contradicts `package.json`, report it.
- Don't license material written by others as the owner's.
