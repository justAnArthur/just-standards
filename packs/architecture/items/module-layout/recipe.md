## Done when
The check passes on the PR's branch: no folder of maintained source holds more than 12 files of its own, and each new folder is a **module** in the sense of `codebase-design`: it groups code that changes together, under a name from the domain, with an `index.ts` as its **interface**. `module-seams` still passes.

## Make what is missing
Install the method once: `npx skills add mattpocock/skills@improve-codebase-architecture`, `npx skills add mattpocock/skills@codebase-design` and `npx skills add mattpocock/skills@domain-modeling`. Then:
1. Read `GLOSSARY.md` and `docs/adr/` if they exist; the domain's words name the folders.
2. Draw the import graph of the flat folder: which files import which. Group files that call each other and change together (`git log --name-only` shows what changes together). Each group is a candidate module; apply the deletion test to any group that only passes calls through.
3. Move each group into its folder with `git mv`, so history follows. Rewrite the imports, and give the folder an `index.ts` that exports what callers use, nothing more.
4. Point callers outside the folder at the `index.ts`. Fix any cycle by moving the shared piece down a level, not by re-exporting around it.
5. Run the repo's typecheck and tests after each move.
- Paths built at runtime (`import.meta.dir`, `__dirname`, `path.join(…, '../x')`) don't move with `git mv`: search for them.

## Hand off only when
The grouping needs a decision only the owner can make (two equally good splits, or a split that changes a public package's exports): write the candidates as `improve-codebase-architecture`'s report, with before/after diagrams, and hand that off instead of code.

## Owning layer
- **The repo:** its own source folders; the proposal names the modules and which files move where.
- **Person:** the module boundaries are a design decision: the worker proposes them (`fix: propose`), the owner accepts.

## Forbidden shortcuts
- Splitting a flat folder into numbered or alphabetical folders (`a/`, `b/`, `part-1/`) of twelve files each.
- Moving source into `fixtures/`, `examples/`, `vendor/` or a `generated/` name the check skips.
- Merging many files into one huge file so no folder looks flat.

## Don't
- Don't make folders of 12 by alphabet, file type (`utils/`, `helpers/`, `types/`) or number: the check counts files, a reviewer reads names.
- Don't move tests away from the code they test.
- Don't change behaviour in the same PR: moves and import rewrites only.
