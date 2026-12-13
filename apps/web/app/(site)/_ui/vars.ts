import type { CSSProperties } from 'react'

/** Inline CSS custom properties (`--i`, `--rows`), which React's style type doesn't list. */
export const vars = (custom: Record<`--${string}`, string | number>): CSSProperties => custom as CSSProperties
