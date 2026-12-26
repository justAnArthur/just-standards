## Done when
The check passes on the PR's preview: every tool the page offers has a name of letters, digits, `_`, `-` and `.`, a description that says what it does, and an input schema of type `object`; a form with `toolname` has a `tooldescription`.

## Make what is missing
- Offer what a visitor can do on that page, through the same code the buttons use.
- Say in the description what the tool changes, and let the page ask the visitor before it orders, pays or sends.
- For a tool without inputs: `{ type: 'object', properties: {} }`.

## Stacks
- **React / Next.js:** register in an effect, with an `AbortSignal` that takes the tool back when the component goes.

## Hand off only when
The tools come from a third party's script.

## Owning layer
- **Site:** the component that registers the tools, or the form.

## Forbidden shortcuts
- A description that repeats the name.
- A tool that does something else than it says.
- Taking working tools away to make the check not apply.
