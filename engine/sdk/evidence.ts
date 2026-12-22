// Wording for an outcome's evidence: how many of what were found, and the first few of them.

/** A short list for evidence: the first `max`, and how many more. */
export function listed(items: string[], max = 5, separator = '; ') {
  return items.slice(0, max).join(separator) + (items.length > max ? `${separator}and ${items.length - max} more` : '')
}

/** `count` and the noun for it: `1 file`, `3 files`, `2 children` with `many` given. */
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
