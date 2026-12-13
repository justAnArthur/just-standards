// The footer mark's settled grid: check squares in which the met ones form a tick. Shared by the static SVG the server
// renders (without scripts) and the canvas footer.ts draws.

export const ROWS = 8
export const MET = 0
export const NOT_MET = 1
export const MANUAL = 2
export const CANT = 3
export const FAINT = 4
export const EMPTY = 5
export type Cell = typeof MET | typeof NOT_MET | typeof MANUAL | typeof CANT | typeof FAINT | typeof EMPTY

export const hash = (c: number, r: number) => {
  let h = (c * 374761393 + r * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** The settled state of every cell, states[r * cols + c]; the tick's cells are met. */
export function pattern(cols: number, rows = ROWS): { states: Cell[]; tick: Set<number> } {
  const states: Cell[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = hash(c, r)
      states.push(v < 0.02 ? NOT_MET : v < 0.07 ? MANUAL : v < 0.13 ? CANT : v < 0.17 ? EMPTY : FAINT)
    }
  const tick = new Set<number>()
  const left = Math.round(rows * 0.45)
  const x0 = Math.floor((cols - (left + rows)) / 2)
  const cx = x0 + left - 1
  const put = (c: number, r: number) => {
    if (c < 0 || c >= cols) return
    states[r * cols + c] = MET
    tick.add(r * cols + c)
  }
  for (let j = 0; j < left; j++) {
    put(cx - j, rows - 1 - j)
    put(cx - j + 1, rows - 1 - j)
  }
  for (let j = 0; j < rows; j++) {
    put(cx + j, rows - 1 - j)
    put(cx + j + 1, rows - 1 - j)
  }
  return { states, tick }
}
