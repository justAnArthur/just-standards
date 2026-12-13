// Squares rendered on the server (DESIGN.md §5): the pixel edges of the dark band, the "Scan" step's fill and the "Fix"
// step's row. Seeded, so every build draws the same.

import { vars } from '../vars.ts'

type State = 'met' | 'not_met' | 'manual' | 'couldnt_measure'

/**
 * A ragged edge of touching squares on a grid of true squares: the svg has a fixed height (--rows cells of --cell px)
 * and is cropped ("slice") rather than stretched. flip: dense at the bottom (an edge above the dark band).
 */
export function PixelEdge({ seed, cols = 160, rows = 7, flip = false }: { seed: number; cols?: number; rows?: number; flip?: boolean }) {
  let x = seed
  const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const rects: { c: number; r: number }[] = []
  for (let r = 0; r < rows; r++) {
    const depth = flip ? rows - 1 - r : r // 0 next to the dark section
    for (let c = 0; c < cols; c++) if (depth > 0 && rnd() < Math.pow(1 - depth / rows, 1.15) - 0.04) rects.push({ c, r })
  }
  return (
    <svg className="edge" style={vars({ '--rows': rows })} viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {rects.map(({ c, r }) => (
        // touching squares, a hair of overlap so no seams show
        <rect key={`${c}-${r}`} x={c} y={r} width="1.02" height="1.02" />
      ))}
      {/* the row against the band is solid, so no light seam shows between it and the squares */}
      <rect x="0" y={flip ? rows - 1 : 0} width={cols} height="1" />
    </svg>
  )
}

/** Squares for the "Scan" step: they fill in one by one when the step comes into view. */
export function FillSquares({ n = 40 }: { n?: number }) {
  const states: State[] = Array.from({ length: n }, (_, i) => {
    const r = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1
    return r < 0.62 ? 'met' : r < 0.88 ? 'not_met' : r < 0.95 ? 'manual' : 'couldnt_measure'
  })
  return states.map((s, i) => <i key={i} className={`sq sq-${s}`} style={vars({ '--i': i })} />)
}

/** Squares for the "Fix" step: not met, turning met one after another. */
export function FixRow({ n = 10 }: { n?: number }) {
  return Array.from({ length: n }, (_, i) => <i key={i} className="sq sq-fix" style={vars({ '--i': i })} />)
}
