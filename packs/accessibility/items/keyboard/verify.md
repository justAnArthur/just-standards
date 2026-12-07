## Accept only if
- [ ] A1 the fix lives in the design system or base styles (`components/ui/**`, `globals.css`, tokens) or the header and form components
- [ ] A2 reuses the design system's focus token and accessible primitives (Radix, React Aria, native elements) if they exist
- [ ] A3 the focus colour comes from a design token with 3:1 contrast, not a literal per component
## Reject if
- [ ] R1 a focus style in a transparent or invisible colour
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 controls removed from the header or taken out of the tab order (`tabindex="-1"`)
- [ ] R6 positive `tabindex` values
