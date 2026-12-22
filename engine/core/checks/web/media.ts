// What a file really is, read from its bytes rather than its Content-Type: images, videos, PDFs, pages.
import { inflateSync } from 'node:zlib'
import { toolEnv, which } from '../../env/index.ts'

export type Sniffed = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif' | 'ico' | 'svg' | 'mp4' | 'webm' | 'pdf' | 'html' | 'json' | 'text' | 'empty' | 'unknown'

/** The broad kind a `follow.sniff` asks for. */
export const KIND_OF: Record<Sniffed, 'image' | 'video' | 'pdf' | 'html' | 'json' | 'text' | 'other'> = {
  png: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  avif: 'image',
  ico: 'image',
  svg: 'image',
  mp4: 'video',
  webm: 'video',
  pdf: 'pdf',
  html: 'html',
  json: 'json',
  text: 'text',
  empty: 'other',
  unknown: 'other',
}

const ascii = (bytes: Uint8Array, at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length))

/** The format of `bytes`, from their magic numbers; text formats from their first non-space characters. */
export function sniff(bytes: Uint8Array): Sniffed {
  if (bytes.length === 0) return 'empty'
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (ascii(bytes, 0, 4) === 'GIF8') return 'gif'
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp'
  if (ascii(bytes, 4, 4) === 'ftyp') return /^avi[fs]/.test(ascii(bytes, 8, 4)) ? 'avif' : 'mp4'
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'ico'
  if (ascii(bytes, 0, 5) === '%PDF-') return 'pdf'
  const head = new TextDecoder()
    .decode(bytes.subarray(0, 512))
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase()
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/.test(head)) return 'svg'
  if (/^(<!doctype html|<html|<head|<body|<!--|<meta|<title|<div|<script)/.test(head)) return 'html'
  if (/^[{[]/.test(head)) return 'json'
  // printable text: no control bytes but tab, newline and carriage return
  return bytes.subarray(0, 512).every(byte => byte >= 0x20 || byte === 9 || byte === 10 || byte === 13) ? 'text' : 'unknown'
}

export interface ImageSize {
  format: 'png' | 'jpeg' | 'webp' | 'gif'
  width: number
  height: number
}

// JPEG start-of-frame markers, which carry the size: C0–CF but for DHT (C4), JPG (C8) and DAC (CC).
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

function jpegSize(bytes: Uint8Array, view: DataView) {
  let at = 2
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return undefined
    const marker = bytes[at + 1] as number
    if (marker === 0xff) {
      at += 1 // fill byte
      continue
    }
    if (SOF.has(marker)) return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
    // markers without a length: RSTn, SOI, EOI, TEM
    if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
      at += 2
      continue
    }
    at += 2 + view.getUint16(at + 2)
  }
}

function webpSize(bytes: Uint8Array, view: DataView) {
  const byte = (at: number) => bytes[at] as number
  const chunk = ascii(bytes, 12, 4)
  if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  // lossless: 14 bits of width - 1, then 14 of height - 1, from byte 21
  if (chunk === 'VP8L') {
    return {
      width: 1 + (((byte(22) & 0x3f) << 8) | byte(21)),
      height: 1 + (((byte(24) & 0x0f) << 10) | (byte(23) << 2) | ((byte(22) & 0xc0) >> 6)),
    }
  }
  // extended: 24-bit canvas width - 1 and height - 1
  if (chunk === 'VP8X') {
    const u24 = (at: number) => byte(at) | (byte(at + 1) << 8) | (byte(at + 2) << 16)
    return { width: 1 + u24(24), height: 1 + u24(27) }
  }
}

/** A decoded image: its size and its pixels, four bytes each (red, green, blue, alpha), row by row. */
export interface Pixels {
  width: number
  height: number
  rgba: Uint8Array
}

/**
 * The pixels of a PNG of 8 bits per channel, RGB or RGBA, not interlaced: what Chromium's screenshots are. Throws on any
 * other PNG, never guesses.
 */
export function pngPixels(bytes: Uint8Array): Pixels {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!(bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG')) throw new Error('pngPixels: not a PNG')
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  const [depth, colour, , , interlace] = [bytes[24], bytes[25], bytes[26], bytes[27], bytes[28]]
  if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0)
    throw new Error(`pngPixels: only 8-bit RGB or RGBA without interlace (bit depth ${depth}, colour type ${colour}, interlace ${interlace})`)
  const channels = colour === 6 ? 4 : 3
  const data: Uint8Array[] = []
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at)
    const type = ascii(bytes, at + 4, 4)
    if (type === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length))
    if (type === 'IEND') break
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  if (raw.length < height * (stride + 1)) throw new Error('pngPixels: truncated image data')
  const rows = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? (rows[y * stride + x - channels] as number) : 0
      const up = y > 0 ? (rows[(y - 1) * stride + x] as number) : 0
      const corner = y > 0 && x >= channels ? (rows[(y - 1) * stride + x - channels] as number) : 0
      const value = line[x] as number
      let predicted = 0
      if (filter === 1) predicted = left
      else if (filter === 2) predicted = up
      else if (filter === 3) predicted = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - corner
        const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
      } else if (filter !== 0) throw new Error(`pngPixels: unknown filter ${filter}`)
      rows[y * stride + x] = (value + predicted) & 0xff
    }
  }
  if (channels === 4) return { width, height, rgba: rows }
  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < rows.length; i += 3, j += 4) {
    rgba[j] = rows[i] as number
    rgba[j + 1] = rows[i + 1] as number
    rgba[j + 2] = rows[i + 2] as number
    rgba[j + 3] = 255
  }
  return { width, height, rgba }
}

/** An image's format and pixel size, read from its header bytes; undefined for any other format or a truncated header. */
export function imageSize(bytes: Uint8Array): ImageSize | undefined {
  if (bytes.length < 30) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') return { format: 'png', width: view.getUint32(16), height: view.getUint32(20) }
  if (ascii(bytes, 0, 4) === 'GIF8') return { format: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const size = jpegSize(bytes, view)
    return size && { format: 'jpeg', ...size }
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const size = webpSize(bytes, view)
    return size && { format: 'webp', ...size }
  }
}

export interface VideoInfo {
  container: 'mp4' | 'webm'
  duration_s?: number
  width?: number
  height?: number
  /** fourcc or codec names: avc1, hvc1, av01, vp09, mp4a… */
  codecs: string[]
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta'])

/** Duration, size and codecs of an MP4 (ISO BMFF), from its `moov` box; undefined when `moov` isn't in the bytes. */
export function mp4Info(bytes: Uint8Array): VideoInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const info: VideoInfo = { container: 'mp4', codecs: [] }
  let sawMoov = false
  const walk = (start: number, end: number) => {
    let at = start
    while (at + 8 <= end) {
      let size = view.getUint32(at)
      const type = ascii(bytes, at + 4, 4)
      let header = 8
      if (size === 1 && at + 16 <= end) {
        size = Number(view.getBigUint64(at + 8))
        header = 16
      } else if (size === 0) size = end - at
      if (size < header || at + size > end) return
      const body = at + header
      const boxEnd = at + size
      if (type === 'moov') sawMoov = true
      if (CONTAINERS.has(type)) walk(body, at + size)
      else if (type === 'mvhd' && body + (bytes[body] === 1 ? 32 : 20) <= boxEnd) {
        const version = bytes[body]
        const scale = view.getUint32(body + (version === 1 ? 20 : 12))
        const duration = version === 1 ? Number(view.getBigUint64(body + 24)) : view.getUint32(body + 16)
        if (scale > 0) info.duration_s = duration / scale
      } else if (type === 'tkhd') {
        const version = bytes[body]
        const offset = body + (version === 1 ? 88 : 76)
        if (offset + 8 <= at + size) {
          const width = view.getUint32(offset) / 65536
          const height = view.getUint32(offset + 4) / 65536
          if (width > 0 && height > 0) Object.assign(info, { width, height })
        }
      } else if (type === 'stsd' && body + 8 <= boxEnd) {
        // version/flags (4), entry count (4), then sample entries: size (4) and the codec's fourcc (4)
        const count = view.getUint32(body + 4)
        let entry = body + 8
        for (let i = 0; i < count && entry + 8 <= boxEnd; i++) {
          const length = view.getUint32(entry)
          info.codecs.push(ascii(bytes, entry + 4, 4))
          if (length < 8) break
          entry += length
        }
      }
      at += size
    }
  }
  walk(0, bytes.length)
  return sawMoov ? info : undefined
}

/** Duration, size and codecs through `ffprobe`, for containers this module doesn't parse; undefined without ffprobe. */
export async function ffprobe(bytes: Uint8Array): Promise<Omit<VideoInfo, 'container'> | undefined> {
  const bin = which('ffprobe')
  if (!bin) return undefined
  const proc = Bun.spawn([bin, '-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', '-i', 'pipe:0'], {
    stdin: new Blob([bytes]),
    env: toolEnv(),
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  if (code !== 0) return { codecs: [] }
  const data = JSON.parse(out) as { format?: { duration?: string }; streams?: { codec_name?: string; width?: number; height?: number }[] }
  const video = data.streams?.find(stream => stream.width)
  const duration = Number(data.format?.duration)
  return {
    duration_s: Number.isFinite(duration) ? duration : undefined,
    width: video?.width,
    height: video?.height,
    codecs: (data.streams ?? []).map(stream => stream.codec_name ?? '').filter(Boolean),
  }
}

/** What a video file holds: parsed for MP4, through ffprobe for WebM. */
export async function videoInfo(bytes: Uint8Array): Promise<VideoInfo | undefined> {
  const kind = sniff(bytes)
  if (kind === 'mp4') {
    let parsed: VideoInfo | undefined
    try {
      parsed = mp4Info(bytes)
    } catch {
      // a truncated or malformed box: ffprobe may still read it
    }
    return parsed ?? { container: 'mp4', ...((await ffprobe(bytes)) ?? { codecs: [] }) }
  }
  if (kind === 'webm') {
    const probed = await ffprobe(bytes)
    return probed && { container: 'webm', ...probed }
  }
}
