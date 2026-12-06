## Done when
The check passes on the PR's branch: a root `GLOSSARY.md` (or a `GLOSSARY-MAP.md` with one per context) in `domain-modeling`'s format defines at least five terms of this codebase's domain as `**Term**:`, each with a one- or two-sentence definition and an `_Avoid_:` line, and most of them appear in the code.

## Make what is missing
Install `domain-modeling` (`npx skills add mattpocock/skills@domain-modeling`) and follow its GLOSSARY-FORMAT.md:
- Collect the nouns the code, README and docs use for the domain: type names, module and folder names, CLI commands, UI labels.
- Where several words name one thing, pick the one the code uses most and list the others under `_Avoid_`.
- Define what each term *is*, not what it does, and bold other terms inside a definition.
- Only terms of this domain: leave general programming words (cache, timeout, handler) out.

## Hand off only when
Never: the terms are in the code and the docs.

## Owning layer
- **The repo:** a root `GLOSSARY.md` (or one per context, linked from `GLOSSARY-MAP.md`), with terms taken from the code and docs.
- **Person:** which word wins when the code and the people use two for one thing.

## Forbidden shortcuts
- A glossary of words the code never says, or of general programming words (`index`, `config`, `handler`) to reach the count.
- Terms matched only inside longer identifiers.
- Renaming code identifiers just to contain glossary words, without the concept behind them.

## Don't
- Don't list words just because the code has them (`index`, `config`, `utils`): a glossary names the domain.
- Don't put implementation details in definitions: `GLOSSARY.md` is a glossary, not a spec.
