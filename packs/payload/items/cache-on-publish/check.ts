import type { Context } from 'just-standards/sdk'
import { lineAt } from 'just-standards/sdk/next'
import { codeOf, perPayloadApp, withoutComments } from 'just-standards/sdk/payload'

const DAY = 86_400
/** A file that reads the CMS: Payload's local API, its config, or the toolkit's query helpers. */
const READS_CMS =
  /\bgetPayload\b|@payload-config|\bpayload\.(find|findByID|findGlobal|count)\s*\(|from\s+['"](payload|@justanarthur\/payload-www(\/[\w/-]+)?)['"]/
/** Next's built-in cacheLife profiles that refresh more often than daily. */
const SHORT_PROFILE = /\bcacheLife\s*\(\s*['"](seconds|minutes|hours)['"]/g
const CLEARS = /\b(revalidateTag|updateTag|revalidatePath)\s*\(/
/** Org toolkits whose reads tag themselves and whose plugin clears the tags on change (@pro-laico/payload-revalidate). */
const TAGGING_TOOLKITS = ['@pro-laico/payload-revalidate', '@justanarthur/payload-www']

const seconds = (expression: string) => {
  const value = Number(expression.replace(/_/g, ''))
  return Number.isFinite(value) ? value : undefined
}

/**
 * CMS content is cached until an editor changes it, and the change clears that cache: Payload hooks call
 * revalidateTag/updateTag (or the toolkit's revalidate plugin does), and nothing reading the CMS refreshes on a timer
 * shorter than a day. A timer serves stale pages until it runs out and regenerates pages that didn't change.
 */
export default (ctx: Context) =>
  perPayloadApp(ctx, async (app, co) => {
    const code = await Promise.all(codeOf(app).map(async path => ({ path, text: withoutComments((await co.read(path)) ?? '') })))
    const cms = code.filter(({ text }) => READS_CMS.test(text))
    const clearing = code.filter(({ text }) => CLEARS.test(text))
    const toolkit = TAGGING_TOOLKITS.find(name => app.deps[name])

    const timed: string[] = []
    const untagged: string[] = []
    const uncleared: string[] = []
    for (const { path, text } of cms) {
      const at = (index: number) => `${path}:${lineAt(text, index)}`
      for (const match of text.matchAll(/\bexport\s+const\s+revalidate\s*=\s*([\d_]+)/g)) {
        const value = seconds(match[1]!)
        if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate = ${value}`)
      }
      for (const match of text.matchAll(/\brevalidate\s*:\s*([\d_]+)/g)) {
        const value = seconds(match[1]!)
        if (value !== undefined && value > 0 && value < DAY) timed.push(`${at(match.index)} revalidate: ${value}`)
      }
      for (const match of text.matchAll(SHORT_PROFILE)) timed.push(`${at(match.index)} cacheLife('${match[1]}')`)

      const cached = /(['"])use cache(: *\w+)?\1/.test(text) || /\bunstable_cache\s*\(/.test(text)
      const tags = [
        ...[...text.matchAll(/\bcacheTag\s*\(([^)]*)\)/g)].flatMap(match => [...match[1]!.matchAll(/(['"`])([^'"`]+)\1/g)].map(tag => tag[2]!)),
        ...[...text.matchAll(/\btags\s*:\s*\[([^\]]*)\]/g)].flatMap(match => [...match[1]!.matchAll(/(['"`])([^'"`]+)\1/g)].map(tag => tag[2]!)),
      ]
      const tagged = tags.length > 0 || /\bcacheTag\s*\(/.test(text) || /\b(createCacheHelpers|findDoc)\b/.test(text)
      // a cached function that only calls other cached queries takes their tags: Next carries an inner entry's tags
      // to the entry around it, so only a direct read of the local API needs its own
      const direct = /\bpayload\.(find|findByID|findGlobal|count)\s*\(/.test(text)
      if (cached && direct && !tagged) untagged.push(path)
      for (const tag of tags) {
        // a tag built per document (`${collection}:${id}`) is cleared by whatever clears per document: the toolkit's
        // plugin, or a hook that passes a computed tag
        if (tag.includes('${')) {
          if (toolkit || clearing.some(file => /\b(revalidateTag|updateTag)\s*\(\s*[^'"\s)]/.test(file.text))) continue
          uncleared.push(`${tag} (${path})`)
          continue
        }
        // cleared: the tag is named in code that clears a cache (a hook calling revalidateTag, a helper it calls)
        const named = new RegExp(`(['"\`])${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`)
        if (!clearing.some(file => named.test(file.text.replace(/\bcacheTag\s*\([^)]*\)/g, '')))) uncleared.push(`'${tag}' (${path})`)
      }
    }

    const problems = [
      ...(timed.length ? [`CMS reads refresh on a timer shorter than a day, not when an editor publishes: ${timed.join(', ')}`] : []),
      ...(untagged.length ? [`cached CMS reads with no cache tag, so publishing can't clear them: ${untagged.join(', ')}`] : []),
      ...(uncleared.length ? [`cache tags no hook clears: ${uncleared.join(', ')}`] : []),
    ]
    if (problems.length) return { fail: problems.join('; ') }
    if (clearing.length === 0 && !toolkit) {
      return cms.some(({ text }) => /(['"])use cache/.test(text) || /\bunstable_cache\s*\(/.test(text))
        ? { fail: 'CMS reads are cached, but nothing calls revalidateTag, updateTag or revalidatePath when an editor publishes' }
        : { pass: 'CMS content is read per request, with no cache to go stale' }
    }
    const by = [
      ...(clearing.length ? [`${clearing.length} file${clearing.length === 1 ? '' : 's'} clearing tags (${clearing[0]!.path})`] : []),
      ...(toolkit ? [toolkit] : []),
    ]
    return { pass: `CMS content is cached until a change clears it: ${by.join(', ')}` }
  })
