import { inflateSync } from 'node:zlib'

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
/** Past this many pixels the image isn't decoded: 40 MP would take hundreds of megabytes. */
const MAX_PIXELS = 40_000_000

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/**
 * The share of a PNG's pixels that have its first pixel's colour (1 for one colour), decoded from its IDAT; undefined
 * for an interlaced, truncated or oversized PNG, which isn't judged. Below 8 bits a byte (several pixels) is the unit.
 */
export function pngSameColour(bytes: Uint8Array): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let depth = 8
  let colour = 2
  const data: Uint8Array[] = []
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      if (body.length < 13 || body[12] !== 0) return undefined // interlaced (Adam7): not decoded
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      depth = body[8] as number
      colour = body[9] as number
    } else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  const channels = CHANNELS[colour]
  if (!width || !height || !channels || !data.length || width * height > MAX_PIXELS) return undefined
  let raw: Uint8Array
  try {
    raw = inflateSync(Buffer.concat(data))
  } catch {
    return undefined
  }
  const bpp = Math.max(1, Math.ceil((channels * depth) / 8))
  const stride = Math.ceil((width * channels * depth) / 8)
  if (raw.length < height * (stride + 1)) return undefined
  let previous = new Uint8Array(stride)
  let row = new Uint8Array(stride)
  let first: Uint8Array | undefined
  let same = 0
  let units = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? (row[x - bpp] as number) : 0
      const up = previous[x] as number
      const corner = x >= bpp ? (previous[x - bpp] as number) : 0
      const value = line[x] as number
      row[x] =
        filter === 1
          ? value + left
          : filter === 2
            ? value + up
            : filter === 3
              ? value + ((left + up) >> 1)
              : filter === 4
                ? value + paeth(left, up, corner)
                : value
    }
    first ??= row.slice(0, bpp)
    for (let x = 0; x + bpp <= stride; x += bpp) {
      units++
      let equal = true
      for (let i = 0; i < bpp; i++) if (row[x + i] !== first[i]) equal = false
      if (equal) same++
    }
    ;[previous, row] = [row, previous]
  }
  return units ? same / units : undefined
}
