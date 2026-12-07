import type { Context } from 'just-standards/sdk'
import { closing, configFiles, lineAt, listed, perApp, withoutComments } from 'just-standards/sdk/next'

/** Each `images: {…}` object in a config file, with where it starts. */
function imageBlocks(text: string) {
  const code = withoutComments(text)
  return [...code.matchAll(/(^|[\s,{])images\s*:\s*\{/g)].map(match => {
    const open = match.index + match[0].length - 1
    return { code, open, block: code.slice(open, closing(code, open) + 1) }
  })
}

/** Hosts anyone can put files on: a wildcard under them lets any other customer's bucket or app through. */
const SHARED =
  /^(amazonaws\.com|s3\.amazonaws\.com|cloudfront\.net|vercel\.app|netlify\.app|pages\.dev|workers\.dev|githubusercontent\.com|googleusercontent\.com|storage\.googleapis\.com|blob\.core\.windows\.net|supabase\.co|r2\.dev|herokuapp\.com|github\.io|fly\.dev|onrender\.com)$/

/** Why a remotePatterns hostname admits hosts the site doesn't own, or undefined when it names them. */
function tooWide(hostname: string) {
  const rest = hostname.replace(/^(\*\*?\.)+/, '')
  if (rest === hostname) return hostname.includes('*') ? 'a wildcard inside the hostname allows any host' : undefined
  if (rest.includes('*') || !rest.includes('.')) return `${hostname} allows any host`
  if (SHARED.test(rest)) return `${hostname} allows anyone's files on a shared host: name the bucket or project`
  return undefined
}

export default (ctx: Context) =>
  perApp(ctx, async (app, co) => {
    const hits: string[] = []
    for (const file of await configFiles(app, co)) {
      for (const { code, open, block } of imageBlocks(file.text)) {
        const at = (index: number) => `${file.path}:${lineAt(code, open + index)}`
        const domains = block.match(/[{,\s]domains\s*:/)
        if (domains?.index !== undefined) hits.push(`${at(domains.index)} (images.domains is deprecated: remotePatterns)`)
        for (const match of block.matchAll(/hostname\s*:\s*['"`]([^'"`]*)['"`]|new URL\(\s*['"`]https?:\/\/([^/'"`]*)/g)) {
          const why = tooWide((match[1] ?? match[2]) as string)
          if (why) hits.push(`${at(match.index)} (${why})`)
        }
        const svg = block.match(/dangerouslyAllowSVG\s*:\s*true/)
        if (svg?.index !== undefined && !/contentSecurityPolicy\s*:/.test(block))
          hits.push(`${at(svg.index)} (SVGs allowed without images.contentSecurityPolicy)`)
      }
    }
    if (hits.length > 0) return { fail: `the image optimizer accepts more than it should: ${listed(hits)}` }
    return { pass: 'images take remotePatterns for named hosts' }
  })
