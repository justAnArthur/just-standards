import { type Context, get, type Outcome, resolve, select } from 'just-standards/sdk'
import { imageSize } from 'just-standards/sdk/image'

export { imageSize, type Size } from 'just-standards/sdk/image'

const WIDTH = 1200
const HEIGHT = 630
const TOLERANCE = 0.05
const MAX_BYTES = 5_000_000

/** The body, up to one byte past `limit`, so a larger file is known to be too large without downloading all of it. */
async function readUpTo(response: Response, limit: number) {
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  while (length <= limit) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    length += value.length
  }
  await reader.cancel()
  return Buffer.concat(chunks)
}

const near = (value: number, target: number) => Math.abs(value - target) <= target * TOLERANCE
const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

export default async function ogImageSize({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  const home = resolve('/', asset.url)
  let html: string
  try {
    html = await (await get(home)).text()
  } catch (error) {
    return { state: 'error', evidence: `${home} did not answer (${(error as Error).message})` }
  }
  const content = (await select(html, 'meta[property="og:image"]'))[0]?.attrs.content?.trim()
  if (!content) return { state: 'fail', evidence: `no og:image on ${home}` }
  const image = new URL(content, home).href

  let response: Response
  try {
    response = await get(image)
  } catch (error) {
    return { state: 'fail', evidence: `the og:image ${image} did not answer (${(error as Error).message})` }
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return { state: 'fail', evidence: `the og:image ${image} answered ${response.status}` }
  }
  const declared = Number(response.headers.get('content-length'))
  if (declared > MAX_BYTES) {
    await response.body?.cancel()
    return { state: 'fail', evidence: `the og:image ${image} is ${megabytes(declared)}, over ${megabytes(MAX_BYTES)}` }
  }
  const bytes = await readUpTo(response, MAX_BYTES)
  if (bytes.length > MAX_BYTES) return { state: 'fail', evidence: `the og:image ${image} is over ${megabytes(MAX_BYTES)}` }

  const size = imageSize(bytes)
  if (!size) {
    const type = response.headers.get('content-type') || 'an unknown type'
    return { state: 'fail', evidence: `the og:image ${image} (${type}) is not a PNG, JPEG, WebP or GIF, which every platform shows` }
  }
  const shown = `${size.width}×${size.height} ${size.format.toUpperCase()}, ${megabytes(bytes.length)}`
  if (!near(size.width, WIDTH) || !near(size.height, HEIGHT)) {
    return { state: 'fail', evidence: `the og:image ${image} is ${shown}, expected ${WIDTH}×${HEIGHT} (±${TOLERANCE * 100}%)` }
  }
  return { state: 'pass', evidence: `the og:image ${image} is ${shown}` }
}
