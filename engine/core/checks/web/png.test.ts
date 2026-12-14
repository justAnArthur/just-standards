import { expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { pngPixels } from './media.ts'

/** A PNG of the given rows, each a filter byte then its raw (already filtered) bytes; CRCs left zero, as the reader skips them. */
function png(width: number, height: number, colour: 2 | 6, rows: number[][], { depth = 8, interlace = 0 } = {}) {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    new DataView(out.buffer).setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    return out
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([depth, colour, 0, 0, interlace], 8)
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(new Uint8Array(rows.flat()))),
    chunk('IEND', new Uint8Array()),
  ]
  return new Uint8Array(Buffer.concat(parts))
}

test('reads an RGB PNG, unfiltering each of the five filter types', () => {
  // the pixels: row 0 red, green; row 1 blue, white; rows 2-4 the same as row 1, each written with another filter
  const rows = [
    [0, 255, 0, 0, 0, 255, 0], // none
    [1, 0, 0, 255, 255, 255, 0], // sub: white = blue + (255, 255, 0)
    [2, 0, 0, 0, 0, 0, 0], // up: the row above again
    [3, 0, 0, 128, 128, 128, 0], // average: (left + up) / 2 added
    [4, 0, 0, 0, 0, 0, 0], // Paeth: predicts the row above here
  ]
  const { width, height, rgba } = pngPixels(png(2, 5, 2, rows))
  expect({ width, height }).toEqual({ width: 2, height: 5 })
  const pixel = (x: number, y: number) => [...rgba.subarray((y * 2 + x) * 4, (y * 2 + x) * 4 + 4)]
  expect(pixel(0, 0)).toEqual([255, 0, 0, 255])
  expect(pixel(1, 0)).toEqual([0, 255, 0, 255])
  for (const y of [1, 2, 3, 4])
    expect([pixel(0, y), pixel(1, y)]).toEqual([
      [0, 0, 255, 255],
      [255, 255, 255, 255],
    ])
})

test("Paeth picks the upper-left pixel when it's the closest guess", () => {
  // row 0: (100, 100, 100) then (200, 200, 200); row 1 starts at (10, 10, 10). For row 1's second pixel the Paeth guess
  // is left + up - upper-left = 110, nearest the upper-left 100: so 77 is written as 77 - 100 (233). Taking the left
  // pixel would read 87, the one above 21.
  const rows = [
    [0, 100, 100, 100, 200, 200, 200],
    [4, 166, 166, 166, 233, 233, 233], // the first pixel's guess is the one above: 10 is written as 10 - 100 (166)
  ]
  const { rgba } = pngPixels(png(2, 2, 2, rows))
  expect([...rgba.subarray(8, 16)]).toEqual([10, 10, 10, 255, 77, 77, 77, 255])
})

test('reads an RGBA PNG with its alpha', () => {
  expect([...pngPixels(png(1, 1, 6, [[0, 10, 20, 30, 40]])).rgba]).toEqual([10, 20, 30, 40])
})

test('refuses what it does not read, never guesses', () => {
  expect(() => pngPixels(png(1, 1, 2, [[0, 0, 0, 0]], { depth: 16 }))).toThrow('only 8-bit RGB or RGBA')
  expect(() => pngPixels(png(1, 1, 2, [[0, 0, 0, 0]], { interlace: 1 }))).toThrow('only 8-bit RGB or RGBA')
  expect(() => pngPixels(new Uint8Array(40))).toThrow('not a PNG')
})
