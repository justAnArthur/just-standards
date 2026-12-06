## Done when
The check passes on the PR's branch: every import into a folder with an `index.ts` (or `mod.ts`, `main.ts`) goes through that file, and no two sibling folders import each other. The **interface** of each module is what its `index.ts` exports, as `codebase-design` defines it.

## Make what is missing
Use `codebase-design`'s vocabulary and `improve-codebase-architecture`'s method (`npx skills add mattpocock/skills@improve-codebase-architecture` and `@codebase-design`):
- **Import past an entry:** point the import at the module's `index.ts`, and export the name there. If the name is an internal detail the caller shouldn't need, the module is **shallow** at that **seam**: move the behaviour the caller needs behind the interface instead of exporting the detail.
- **Cycle between siblings:** find the import that points the wrong way (`ui` → `domain` is right, `domain` → `ui` is not). Move what both need into the lower module (a type, a constant), or into a new module below both.
- A module's own tests may import its internals; tests of other modules may not.
- Run the typecheck and tests after each change.

## Hand off only when
Breaking the cycle needs a design decision (which module owns a concept): write it up as `improve-codebase-architecture`'s report and hand that off.

## Owning layer
- **The repo:** each module's `index.ts` (its interface) and the importers that reach past it.
- **Person:** which module owns a concept, when breaking a cycle needs that decision.

## Forbidden shortcuts
- Deleting `index.ts` files so the check stops seeing a module.
- `export * from './internals'` in the entry just to route deep imports through it.
- Breaking a cycle by duplicating the shared code in both modules.
- A `utils/` grab-bag both sides import instead of the module the code belongs to.

## Don't
- Don't delete `index.ts` files to make the check stop seeing a module.
- Don't re-export a module's whole internals (`export * from './impl'`) just to route imports: the interface is what callers need.
- Don't move a shared helper into a `utils/` grab-bag: give it the module it belongs to.
