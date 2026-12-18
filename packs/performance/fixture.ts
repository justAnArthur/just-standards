import { crc32, deflateSync } from 'node:zlib'
import type { Asset, Business, Context, LoadedItem } from 'just-standards/sdk'

const business = { id: 'acme', name: 'Acme', assets: [], packs: [], waivers: [] } as unknown as Business

export const contextOf = (asset: Partial<Asset>): Context => ({
  business,
  asset: { id: 'site', kind: 'website', ...asset } as Asset,
  item: {} as LoadedItem,
})

const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const framed = Buffer.alloc(body.length + 8)
  framed.writeUInt32BE(data.length, 0)
  framed.set(body, 4)
  framed.writeUInt32BE(crc32(body), body.length + 4)
  return framed
}

/** A real 1024×1024 greyscale PNG of over 400 KB: noise, which doesn't compress, in its top 430 rows. */
export const heavyPng = (): Uint8Array => {
  const size = 1024
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bits per pixel; colour type 0 is greyscale
  const rows = Buffer.alloc(size * (size + 1)) // each row starts with its filter byte, 0
  let seed = 1
  for (let y = 0; y < 430; y++)
    for (let x = 1; x <= size; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      rows[y * (size + 1) + x] = seed >>> 24
    }
  const signature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())])
}
