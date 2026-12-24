/** What a stranger wrote, as it may be printed: no control characters, nor ones that turn the line's direction, which could hide or rewrite what is shown. */
export const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
