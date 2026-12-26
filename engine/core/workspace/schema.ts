import { z } from 'zod'

export const AssetKind = z.enum(['website', 'webapp', 'mobile', 'repo', 'social', 'newsletter', 'api'])
export type AssetKind = z.infer<typeof AssetKind>

/**
 * Fetches the value as a URL and holds the response to this. The body is read (up to `max_bytes`, or 20 MB), so sizes
 * are real bytes, not the Content-Length header, and `sniff`, `image` and `video` look at what the file is, not what the
 * server says it is.
 */
const Follow = z
  .object({
    status: z.number().default(200),
    content_type: z.string().optional(),
    max_bytes: z.number().int().positive().optional(),
    /** under this many bytes is a placeholder, not the file: a 1×1 GIF, an empty video */
    min_bytes: z.number().int().nonnegative().optional(),
    /** what the bytes are, by their magic numbers */
    sniff: z.enum(['image', 'video', 'pdf', 'html', 'json', 'text']).optional(),
    /** decoded pixel size: exact `width`/`height`, or at least `min_*` */
    image: z
      .object({
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        min_width: z.number().int().positive().optional(),
        min_height: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
    /** duration, codecs and size from the file (MP4 parsed; WebM through ffprobe) */
    video: z
      .object({
        min_s: z.number().nonnegative().optional(),
        max_s: z.number().positive().optional(),
        /** fourcc or codec names, any of: avc1, h264, hvc1, av01, vp09 */
        codecs: z.array(z.string()).optional(),
        min_width: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
export type Follow = z.infer<typeof Follow>

/** Assertions on one value: a header, an attribute, a file, a field. A bare assertion means "exists". */
const value = {
  equals: z.string().optional(),
  matches: z.string().optional(),
  not_matches: z.string().optional(),
  /** chars for text, items for lists */
  min_length: z.number().optional(),
  max_length: z.number().optional(),
  absolute_url: z.boolean().optional(),
  json: z.boolean().optional(),
  /** fetch the value as a URL and expect this of the response */
  follow: Follow.optional(),
  /** a missing value passes: for assertions on something that may be absent, such as `meta[name=robots]` */
  optional: z.boolean().optional(),
  /** the value, resolved against the page, is the page's own URL (a self-referencing canonical) */
  self: z.boolean().optional(),
  /** the value is written in the page's visible text (a JSON-LD phone, an FAQ answer, a price), not only in markup */
  visible_text: z.boolean().optional(),
}
export const ValueAssertion = z.object(value)
export type ValueAssertion = z.infer<typeof ValueAssertion>

/** Another field of the same page a value must not copy: a description that is the title, an og:title that is the site name. */
const Field = z.object({ select: z.string(), attr: z.string().optional() }).strict()

/**
 * The page's JSON-LD nodes of `type` (`@graph` and nested nodes included): at least one, each with every `required`
 * property non-empty, and each `visible` property's value written in the page's visible text.
 */
const JsonLd = z
  .object({
    type: z.union([z.string(), z.array(z.string()).min(1)]),
    required: z.array(z.string()).default([]),
    visible: z.array(z.string()).default([]),
    /** no node of the type passes: for pages that need not have one */
    optional: z.boolean().optional(),
  })
  .strict()
export type JsonLd = z.infer<typeof JsonLd>

/** Crawlers whose user agent `same_for_ua` sends; each must get the page a browser gets. */
export const Crawler = z.enum(['googlebot', 'bingbot', 'gptbot', 'oai-searchbot', 'claudebot', 'perplexitybot', 'ccbot', 'applebot'])
export type Crawler = z.infer<typeof Crawler>

const HttpExpect = z.union([
  z.object({ status: z.number() }).strict(),
  z.object({ jsonld: JsonLd }).strict(),
  /** fetched again as each crawler: the status, robots directives, canonical, title and text must match the browser's */
  z.object({ same_for_ua: z.array(Crawler).min(1) }).strict(),
  z.object({ header: z.string(), ...value }).strict(),
  z.object({ body: z.literal(true), ...value }).strict(),
  z
    .object({
      select: z.string(),
      attr: z.string().optional(),
      /** how many elements may match: `max_count: 1` for one h1 */
      min_count: z.number().int().nonnegative().optional(),
      max_count: z.number().int().nonnegative().optional(),
      /** in a crawl: no two pages share the value (titles, descriptions) */
      unique: z.boolean().optional(),
      /**
       * Every matching element must hold the assertions: a clean tag doesn't hide a junk one. `any: true` asks for one of
       * them only, for selectors that match unrelated elements (several JSON-LD blocks).
       */
      any: z.boolean().optional(),
      /** the value isn't a copy of these fields of the same page (compared trimmed, case and punctuation aside) */
      differs_from: z.array(Field).optional(),
      ...value,
    })
    .strict(),
])
export type HttpExpect = z.infer<typeof HttpExpect>

const CrawlExpect = z.union([HttpExpect, z.object({ in_sitemap: z.literal(true) }).strict()])
export type CrawlExpect = z.infer<typeof CrawlExpect>

const RepoExpect = z.union([
  z.object({ file: z.string(), ...value }).strict(),
  /** a path that must not be tracked */
  z.object({ untracked: z.string() }).strict(),
  // at least `min` tracked files match the glob, such as `brand/**/*.svg` or `{AGENTS,CLAUDE}.md`
  z
    .object({
      glob: z.string(),
      min: z.number().int().nonnegative().default(1),
      /** at most this many: `max: 0` forbids the files */
      max: z.number().int().nonnegative().optional(),
      /** globs left out of the count: `**\/.env.example` */
      except: z.array(z.string()).default([]),
    })
    .strict(),
  /** a regex over the tracked files matching `in`; `none` fails on any match instead of requiring one */
  z.object({ grep: z.string(), in: z.string().default('**/*'), none: z.boolean().default(false) }).strict(),
])
export type RepoExpect = z.infer<typeof RepoExpect>

export const GithubField = z.enum(['description', 'topics', 'homepage', 'license', 'readme', 'archived', 'private'])
export type GithubField = z.infer<typeof GithubField>
const GithubExpect = z.object({ field: GithubField, ...value }).strict()
export type GithubExpect = z.infer<typeof GithubExpect>

const Impact = z.enum(['minor', 'moderate', 'serious', 'critical'])

/**
 * Which axe violations an item answers for: those with one of `impact`, and, when given, of one of `rules` (axe rule
 * ids, `color-contrast`) and with one of `tags` (`wcag143`, `EN-9.1.4.3`). Several items can split axe's rules between
 * them: each keeps to its own success criteria, with its own basis and recipe.
 */
const AxeFilter = z
  .object({
    impact: z.array(Impact).min(1).default(['serious', 'critical']),
    rules: z.array(z.string().min(1)).min(1).optional(),
    tags: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict()
export type AxeFilter = z.infer<typeof AxeFilter>

/**
 * Assertions over what a `browser` visit collected, on every page visited:
 * - `axe`: no violation of WCAG 2.2 A/AA rules with one of `impact` (and of its `rules` and `tags`, see AxeFilter);
 * - `console`: no `console.error` or uncaught exception, except messages matching `ignore`;
 * - `transfer`: bytes over the wire (compressed, headers included) of everything the page loaded, and of its scripts;
 * - `trackers`: before any interaction, no request to a known tracker and no tracker or third-party cookie
 *   (`engine/core/checks/web/privacy/trackers.ts`); `allow_cookies` names cookies that are fine anyway.
 */
const BrowserExpect = z.union([
  z.object({ axe: AxeFilter }).strict(),
  z.object({ console: z.object({ ignore: z.string().optional() }) }).strict(),
  z.object({ transfer: z.object({ total_kb: z.number().positive().optional(), js_kb: z.number().positive().optional() }) }).strict(),
  z.object({ trackers: z.object({ allow_cookies: z.string().optional() }) }).strict(),
])
export type BrowserExpect = z.infer<typeof BrowserExpect>

export const Check = z.discriminatedUnion('kind', [
  /**
   * A real Chromium (playwright-core) loads each page in a fresh incognito context and collects: every request (URL,
   * type, bytes, third party, tracker), the cookies set before any interaction, console errors and uncaught exceptions,
   * optionally axe-core's violations (`axe`, implied by an `axe` expectation) and where focus lands on `keyboard.tabs`
   * Tab presses. Production URLs are read from a preview being checked, with its bypass header.
   *
   * Judging is declarative where it can be: `expect` (see BrowserExpect). What a list can't say goes in `script`, the
   * item's own module:
   *   export async function probe(page, visit, ctx): unknown  // optional; runs in the settled page, may click; kept as visit.probe
   *   export default async function (visits: Visit[], ctx: Context): Outcome
   * Both may be given; the outcome fails when either does.
   *
   *   check:
   *     kind: browser
   *     pages: [/]        # paths of the asset's URL
   *     sample: 2         # and two pages sampled from the sitemap
   *     viewport: desktop
   *     expect:
   *       - axe: { impact: [serious, critical] }
   */
  z
    .object({
      kind: z.literal('browser'),
      pages: z.array(z.string()).min(1).default(['/']),
      /** pages sampled across the sitemap, on the asset's host, besides `pages` */
      sample: z.number().int().min(0).max(10).default(0),
      /** mobile: 390×844 at 2× with touch; desktop: 1366×900 */
      viewport: z.enum(['mobile', 'desktop']).default('mobile'),
      /** emulate `prefers-reduced-motion: reduce` */
      reduced_motion: z.boolean().default(false),
      /** run axe-core on each page (WCAG 2.2 A and AA rules) */
      axe: z.boolean().default(false),
      /** press Tab this many times from the top of the page, recording each stop */
      keyboard: z.object({ tabs: z.number().int().positive().max(200).default(40) }).optional(),
      expect: z.array(BrowserExpect).default([]),
      /** the item's module: `probe` and a default judge (see above) */
      script: z.string().optional(),
      /**
       * A page that refused the checker (`CouldntMeasureReason.refused`) or that a firewall answered with a challenge was never read, so by
       * default (`error`) the check couldn't measure it. `judge` hands those visits to the `script` as they are, for an
       * item whose finding is the refusal itself (ai-visibility/reachable): it needs a `script` and takes no `expect`, which
       * would judge a refusal's page as if it were the site's. Left out, it is `error`.
       */
      refusals: z.enum(['error', 'judge']).optional(),
    })
    .superRefine((check, ctx) => {
      if (check.refusals !== 'judge') return
      if (!check.script) ctx.addIssue({ code: 'custom', path: ['refusals'], message: 'refusals: judge needs a script to judge the refused visits' })
      if (check.expect.length)
        ctx.addIssue({ code: 'custom', path: ['expect'], message: "refusals: judge takes no expect: it would judge a refusal's page as the site's" })
    }),
  z.object({
    kind: z.literal('http'),
    requests: z
      .array(
        z.object({
          path: z.string().default('/'),
          /** sent with the request: a crawler's `user-agent` */
          headers: z.record(z.string(), z.string()).optional(),
          expect: z.array(HttpExpect).min(1),
        }),
      )
      .min(1),
  }),
  /**
   * The home page, a sample of the sitemap's pages and pages found by following internal links (so a sitemap that lists
   * one URL can't shrink the sample), on the asset's host, each held to `expect`. One crawl serves every item.
   * `in_sitemap` fails pages the crawl found that the sitemap doesn't list.
   */
  z.object({
    kind: z.literal('crawl'),
    pages: z.number().int().positive().max(100).default(20),
    expect: z.array(CrawlExpect).min(1),
  }),
  /** DNS records of the asset's domain (its URL's host without `www.`), read over DNS-over-HTTPS; one matching record is enough. */
  z.object({
    kind: z.literal('dns'),
    records: z
      .array(
        z.object({
          /** `@` for the domain itself, else a label under it: `_dmarc` */
          name: z.string().default('@'),
          type: z.enum(['TXT', 'MX', 'CAA', 'A', 'AAAA', 'CNAME']),
          expect: ValueAssertion.default({}),
        }),
      )
      .min(1),
  }),
  /** PageSpeed Insights: Chrome's field data (CrUX p75, falling back to the lab run when there is none) and the Lighthouse score. */
  z.object({
    kind: z.literal('psi'),
    path: z.string().default('/'),
    strategy: z.enum(['mobile', 'desktop']).default('mobile'),
    field: z.object({ lcp_ms: z.number().optional(), inp_ms: z.number().optional(), cls: z.number().optional() }).optional(),
    lab: z.object({ performance: z.number().min(0).max(1).optional() }).optional(),
  }),
  z.object({ kind: z.literal('repo'), expect: z.array(RepoExpect).min(1) }),
  z.object({
    kind: z.literal('github'),
    expect: z.array(GithubExpect).min(1),
    /** Only public repos are held to it: a private repo passes, saying so (a homepage nobody outside can open). */
    public_only: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('script'),
    file: z.string().default('check.ts'),
    /**
     * The check runs programs or code of the checked repo (its linter, its tsc). `standards check --repo-code` keeps such items
     * apart from the others: no process that runs beside them may hold a token, which a program of the same user can read.
     */
    runs_repo_code: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('ai'),
    prompt: z.string(),
    model: z.string().default('haiku'),
    /** Pages of the asset's URL the model reads, as served (scripts, styles and SVG removed) */
    pages: z.array(z.string()).default(['/']),
  }),
])
export type Check = z.infer<typeof Check>

/** What an item is about; an item has one or more. The first is its `category`, which older readers group by. */
export const Tag = z.enum([
  'seo',
  'sharing',
  'ai',
  'performance',
  'accessibility',
  'security',
  'privacy',
  'legal',
  'content',
  'conversion',
  'i18n',
  'analytics',
  'ops',
  'brand',
  'docs',
  'code',
  'stack',
  'structure',
])
export type Tag = z.infer<typeof Tag>
/** The single tag older item files and readers use; `tags` replaces it. */
export const Category = Tag
export type Category = Tag

/**
 * How much a pass proves (packs/README.md): `substance` inspects the value itself (bytes, rendered text, a run of the
 * tool); `format` checks its shape; `presence` only that it exists; `external` trusts another service's verdict. A
 * `presence` item can't be `must`.
 */
export const Strength = z.enum(['substance', 'format', 'presence', 'external'])
export type Strength = z.infer<typeof Strength>

/**
 * What the check reads, as the item claims it: the home page, a fixed list of pages, the crawl sample, the whole
 * sitemap, the repo, its GitHub metadata, DNS, or another service. `standards validate` holds it to the check.
 */
export const Scope = z.enum(['home', 'pages', 'crawl', 'sitemap', 'repo', 'github', 'dns', 'external'])
export type Scope = z.infer<typeof Scope>

/**
 * What a site has that makes an item apply, detected on its home page: more than one language, physical locations,
 * trackers, cookies, a login, a CMS, a video. Without it the cell is not applicable, not a pass.
 */
export const Feature = z.enum(['multilingual', 'locations', 'trackers', 'cookies', 'login', 'cms', 'video'])
export type Feature = z.infer<typeof Feature>

/**
 * Who owns the fix: the site's own code, a shared toolkit, the UI library, the content in the CMS, the infrastructure
 * (hosting, DNS, the CDN) or a person (a contract, a renewal, a legal fact).
 */
export const Layer = z.enum(['site', 'toolkit', 'ui', 'cms-content', 'infra', 'person'])
export type Layer = z.infer<typeof Layer>

/** `auto`: a worker may write the fix. `propose`: it never writes code; it files a proposal a person decides on. */
export const FixMode = z.enum(['auto', 'propose'])
export type FixMode = z.infer<typeof FixMode>

/** `must`: broken, illegal, or losing money. `should`: expected of a good asset. `nice`: polish. "Perfect" is every must and should passing. */
export const Severity = z.enum(['must', 'should', 'nice'])
export type Severity = z.infer<typeof Severity>

export const ItemKey = z.string().regex(/^[a-z0-9-]+\/[a-z0-9-]+$/, 'a pack/item key')

/** What a pack answers: how a site turns out (checked on its URL), a feature only some sites have, or how the repo is built. */
export const PackKind = z.enum(['outcome', 'vertical', 'implementation'])
export type PackKind = z.infer<typeof PackKind>

/**
 * What a pack answers, one of eight, in this order everywhere (the report, the overview, the gate). Every item takes its
 * pack's area (packs/README.md).
 */
export const Area = z.enum(['lawful', 'found', 'fast', 'safe', 'usable', 'trustworthy', 'converts', 'built-well'])
export type Area = z.infer<typeof Area>

/**
 * Where a law applies: `eu` covers every member state; the others are ISO 3166 codes in lower case, with a subdivision
 * where a state's own law differs (`us-ca`). An item with none applies everywhere.
 */
export const Jurisdiction = z.enum([
  'eu',
  'at',
  'be',
  'bg',
  'cy',
  'cz',
  'de',
  'dk',
  'ee',
  'es',
  'fi',
  'fr',
  'gr',
  'hr',
  'hu',
  'ie',
  'it',
  'lt',
  'lu',
  'lv',
  'mt',
  'nl',
  'pl',
  'pt',
  'ro',
  'se',
  'si',
  'sk',
  'is',
  'li',
  'no',
  'ch',
  'gb',
  'us',
  'us-ca',
])
export type Jurisdiction = z.infer<typeof Jurisdiction>

/**
 * A framework or tool an item is about, by its npm package name, read from the dependencies of the asset's checkout
 * (never guessed from a live URL). `version` is a semver range (`>=15`).
 */
export const StackName = z.enum(['next', 'payload', 'astro', 'typescript'])
export type StackName = z.infer<typeof StackName>
const Stack = z
  .union([StackName, z.object({ name: StackName, version: z.string().optional() }).strict()])
  .transform(stack => (typeof stack === 'string' ? { name: stack } : stack))
export type Stack = z.output<typeof Stack>

/**
 * Why we may say it: who says so. `law` is a statute or regulation; `regulator` a body that enforces one (the EDPB, a
 * data protection authority); `spec` a standard (W3C, WHATWG, an RFC, schema.org); `official-docs` the docs of the
 * vendor or project the item is about.
 */
export const SourceType = z.enum(['law', 'regulator', 'spec', 'official-docs'])
export type SourceType = z.infer<typeof SourceType>

const Link = z.object({ title: z.string(), url: z.url() }).strict()

/**
 * Why an item is in the standard, one of two kinds: `source`, the cited authorities it follows, or `practice`, a craft
 * rule we hold without one, with the reason in a sentence. A practice shows as "best practice" wherever results are
 * shown (packs/README.md).
 */
export const Basis = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('source'),
      sources: z.array(Link.extend({ type: SourceType, /** the article, section or heading followed */ section: z.string().optional() }).strict()).min(1),
      /**
       * A part of the check its sources don't set (a measure, a threshold), held as practice: why, in a sentence, and the
       * craft sources that describe it. The item rests on its sources; this part is recorded with it, its why checked by
       * `standards validate` and its references watched by `standards sources`. Nothing shows it to a visitor yet.
       */
      practice: z
        .object({ why: z.string().min(1), references: z.array(Link).optional() })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('practice'),
      why: z.string().min(1),
      /** craft sources that describe the practice, without authority */
      references: z.array(Link).optional(),
    })
    .strict(),
])
export type Basis = z.infer<typeof Basis>

/**
 * Where an item can run: `anonymous` on a scan of any URL; `site` only on a saved site (a quota, a rate limit, or probes
 * the owner must allow); `source` only with the site's repo.
 */
export const RunsOn = z.enum(['anonymous', 'site', 'source'])
export type RunsOn = z.infer<typeof RunsOn>

/** `model`: its check asks a model (the AI judge), so it runs within the AI budget. */
export const Cost = z.enum(['free', 'model'])
export type Cost = z.infer<typeof Cost>

/** For items that read the repo: `repo` runs once per repo, `app` on each site's app folder. */
export const Level = z.enum(['repo', 'app'])
export type Level = z.infer<typeof Level>

/** How long a result stays fresh by default: the watch re-checks it after this, the owner may override it per site. */
export const Interval = z.enum(['daily', 'weekly', 'monthly'])
export type Interval = z.infer<typeof Interval>

/**
 * What a pack version changed, per entry (one kind or several): `editorial` changes no check (wording, basis sources, a
 * move to another pack) and bumps no item version; every other kind changes what some check measures.
 */
export const Change = z.enum(['added', 'tightened', 'loosened', 'fixed-false-positive', 'severity', 'moved', 'editorial', 'removed'])
export type Change = z.infer<typeof Change>

const AppliesWhen = z
  .object({
    /**
     * Older: only for assets whose code uses this dependency, in this version range (`>=15`), read from the asset's local
     * checkout. `stacks` replaces it.
     */
    dependency: z.string().optional(),
    version: z.string().optional(),
    /** Only for sites that have this: without it the cell is not applicable (`na`), never a pass. */
    feature: Feature.optional(),
  })
  .strict()
  .refine(when => !when.version || when.dependency, 'a version needs a dependency')

/**
 * What an asset may set for one item (packs/README.md, "Settings"): a JSON Schema of `type: object` whose `properties`
 * name the settings, in `item.yml` as `settings:`. Only an item whose check is code (a `script`, or a browser check's
 * `script`) reads them, as `ctx.settings`. The engine compiles it with zod's `fromJSONSchema` and refuses any property
 * the schema doesn't name, so a misspelt setting is an error, never ignored.
 */
const SettingsSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(z.string(), z.record(z.string(), z.unknown())).refine(properties => Object.keys(properties).length > 0, 'name at least one'),
  })
  .loose()
  .superRefine((schema, ctx) => {
    try {
      z.fromJSONSchema(schema)
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: `not a JSON Schema zod can read: ${(error as Error).message}` })
    }
  })

const ItemFields = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive(),
  title: z.string(),
  /** a column head in the grid, under 20 characters */
  label: z.string().max(20).optional(),
  why: z.string(),
  applies_to: z.array(AssetKind).min(1),
  /** The group in its pack: one fix site (`security/headers` is one headers() block). The key stays `pack/item`. */
  group: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  tags: z.array(Tag).default([]),
  /** Older files: one tag. Read as `tags: [category]`. */
  category: Tag.optional(),
  severity: Severity.default('should'),
  strength: Strength.optional(),
  scope: Scope.optional(),
  /** Passing this item makes these not applicable: a stricter item covers a looser one. */
  implies: z.array(z.lazy(() => ItemKey)).default([]),
  fix: FixMode.optional(),
  layer: Layer.default('site'),
  /** Keys this item had before it moved or merged (`website/og-image`): saved results, waivers, labels and `requires` still find it. */
  aliases: z.array(z.lazy(() => ItemKey)).default([]),
  /**
   * Those of `aliases` that were other items merged into this one, not this item under an older key: a waiver saved
   * under one doesn't carry over (it waived a narrower check), and a pass saved under one never counts as this item's.
   */
  merged: z.array(z.lazy(() => ItemKey)).default([]),
  /** Why we may say it: its sources or a practice (see Basis). Shown to workers and in specs; its URLs are watched by `standards sources`. */
  basis: Basis.optional(),
  /** Older: the sources it follows, before `basis`. Read as they are; `standards validate` asks for a basis instead. */
  sources: z.array(z.object({ title: z.string(), url: z.url() })).optional(),
  /** Where the law it follows applies; every Lawful item names them. */
  jurisdictions: z.array(Jurisdiction).min(1).optional(),
  /** Only for assets whose checkout uses one of these (by dependency, in its version range); none: every stack. */
  stacks: z.array(Stack).min(1).optional(),
  runs_on: RunsOn.optional(),
  cost: Cost.optional(),
  level: Level.optional(),
  interval: Interval.optional(),
  /** What automation never covers here, for a person to look at even when the check is met ("the alt text says what the image shows"). */
  manual: z.array(z.string().min(1)).min(1).optional(),
  applies_when: AppliesWhen.optional(),
  /** Items that must pass first, on this asset or one sharing its repo: a fix starts from what they provide (brand assets, a design system). */
  requires: z.array(ItemKey).default([]),
  /** It requests paths a firewall reads as an attack (`/.env`, `/.git/HEAD`): only checked when asked for by name, or for a business that allows it. */
  intrusive: z.boolean().default(false),
  /**
   * A ratchet: findings already in the repo's `.standards/baseline.json` don't fail the cell, new or grown ones do, and
   * the baseline itself may only shrink against the default branch's. Its check must report `findings`.
   */
  ratchet: z.boolean().default(false),
  /** Whether a PR's preview can show it: `false` for what only production has (the TLS certificate, DNS, field data, the CDN). */
  preview: z.boolean().default(true),
  /** Its check reads the repo's git history (every commit): the asset's checkout is a full clone, never shallow. */
  history: z.boolean().default(false),
  /** Programs a worker needs to fix it (`ffmpeg`, `rsvg-convert`); a fix run checks they are installed before it starts. */
  tools: z.array(z.string().regex(/^[\w.-]+$/)).default([]),
  owner_role: z.string().optional(),
  /** What an asset may set for this item (`settings.<pack/item>` on the asset), as a JSON Schema; see SettingsSchema. */
  settings: SettingsSchema.optional(),
  check: Check,
})

/** Tags that make an item a decision for a person by default (`fix: propose`). */
const PROPOSE_TAGS = new Set<Tag>(['stack', 'structure'])

export const Item = ItemFields.transform((item, ctx) => {
  const tags = item.tags.length ? item.tags : item.category ? [item.category] : []
  if (tags.length === 0) ctx.addIssue({ code: 'custom', path: ['tags'], message: 'give tags (or the older category)' })
  // a ratchet compares what the check counted; only a script check counts, so only its fail can be held to a baseline
  if (item.ratchet && item.check.kind !== 'script')
    ctx.addIssue({ code: 'custom', path: ['ratchet'], message: 'a ratchet item needs a script check that returns its findings' })
  if (item.basis && item.sources) ctx.addIssue({ code: 'custom', path: ['sources'], message: 'give one basis: sources moved into basis.sources' })
  // declarative checks have no code to read settings with
  if (item.settings && item.check.kind !== 'script' && !(item.check.kind === 'browser' && item.check.script))
    ctx.addIssue({ code: 'custom', path: ['settings'], message: 'only a script check, or a browser check with a script, reads settings' })
  const category = item.category ?? (tags[0] as Tag)
  const fix = item.fix ?? (tags.some(tag => PROPOSE_TAGS.has(tag)) ? 'propose' : 'auto')
  // `sources` stays what workers, specs and apps read: the cited authorities, never a practice's references.
  const sources = item.basis ? (item.basis.kind === 'source' ? item.basis.sources.map(({ title, url }) => ({ title, url })) : []) : (item.sources ?? [])
  return { ...item, tags, category, fix, sources }
})
export type Item = z.output<typeof Item>

export const Pack = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().positive(),
  title: z.string(),
  description: z.string().optional(),
  kind: PackKind.optional(),
  /** in order; `since` is the pack version that added the item */
  items: z.array(z.union([z.string(), z.object({ id: z.string(), since: z.number().int().positive() })])),
  /** What makes the pack's items count, and where they rank (packs/README.md); `standards validate` asks for it. */
  area: Area.optional(),
  /** Part of the standard, released as just-standards vN: only this repo's packs may say so, and they are strict. */
  verified: z.boolean().default(false),
  changelog: z
    .array(
      z.object({
        version: z.number(),
        date: z.string(),
        /** what kind of change it is; entries from TYPED_CHANGES_SINCE on need one */
        change: z.union([Change, z.array(Change).min(1)]).optional(),
        notes: z.string(),
      }),
    )
    .default([]),
  /**
   * Held to the strict rules (`standards validate`): every item has a junk-fixture test, a check as wide as its claim,
   * and a recipe that names the owning layer and the forbidden shortcuts. Without it they are warnings.
   */
  strict: z.boolean().default(false),
})
export type Pack = z.infer<typeof Pack>

export const Asset = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  kind: AssetKind,
  url: z.url().optional(),
  /** owner/name on GitHub */
  repo: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional(),
  /** local checkout; `~` allowed */
  path: z.string().optional(),
  stack: z.string().optional(),
  /** The name of a secret in the workspace's `secrets.yml` that holds the Vercel project's Protection Bypass for Automation, for checking PR previews */
  vercel_bypass: z.string().optional(),
  /**
   * The name of the secret this website's firewall lets the checker through with: sent as `x-standards-check` and
   * `x-vercel-protection-bypass` on every request to the site's own origin (and its preview's), never to another host.
   * Read from STANDARDS_SECRET_<NAME>, else the workspace's `secrets.yml`. See packs/README.md.
   */
  check_bypass: z.string().optional(),
  /**
   * Settings for items that need input the asset can't show (the market an offer page sells to, a sending domain's DKIM
   * selectors), by item key: `{ 'deliverability/dkim': { selectors: [s1] } }`. Each is held to the schema the item
   * declares (`settings:` in its item.yml) when the workspace loads and again before the check runs. See packs/README.md.
   */
  settings: z.record(ItemKey, z.record(z.string(), z.unknown())).optional(),
})
export type Asset = z.infer<typeof Asset>

export const Business = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  assets: z.array(Asset).min(1),
  /** `website` follows the latest version, `website@1` stays on it */
  packs: z.array(z.string().regex(/^[a-z0-9-]+(@\d+)?$/)),
  worker: z.string().optional(),
  /** Run intrusive items (probes of `/.env` and the like) in every check: only for sites whose firewall lets the checker through. */
  intrusive: z.boolean().optional(),
  waivers: z.array(z.object({ item: z.string(), asset: z.string().optional(), reason: z.string(), until: z.iso.date().optional() })).default([]),
})
export type Business = z.infer<typeof Business>

/** Claude Code's `--permission-mode` values. */
export const PermissionMode = z.enum(['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions'])
export type PermissionMode = z.infer<typeof PermissionMode>

/**
 * The part of a run's cost cap that is kept for its reviews unless its worker says otherwise: measured on small fixes, a review costs about
 * two thirds of what the worker did. The worker's process gets its limit once, when it starts, for all its rounds.
 */
export const REVIEW_SHARE = 0.4

export const Worker = z.object({
  id: z.string(),
  runtime: z.literal('claude-code'),
  profile: z.string().default('~/.claude'),
  /**
   * `api_key`: the worker and its reviewer sign in with ANTHROPIC_API_KEY, and all that they run can read it: for a machine that is made for
   * one run. `profile`: with the profile's own login, and the key is kept from them.
   */
  auth: z.enum(['profile', 'api_key']).default('profile'),
  model: z.string(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  // Claude Code renamed `default` to `manual`; older workers.yml files still say `default`.
  permission_mode: z.preprocess(mode => (mode === 'default' ? 'manual' : mode), PermissionMode.default('acceptEdits')),
  /** Claude Code's permission rules, each an argument of its own: one that starts with `-` would be read as a flag. */
  allow: z.array(z.string().regex(/^(?!-)/, 'an allow rule can’t start with -')).default([]),
  /** The most a run may cost (USD), its worker, its reviews and every round of them together. */
  max_cost_usd: z.number().positive().default(10),
  /**
   * Tokens of context past which Claude Code compacts the worker's session (`--autocompact`, at least 100k). Each turn
   * reads the whole context again, so a run's cost grows with it: runs left at the model's 1M window reached 300k to
   * 600k tokens a turn, and replayed under 200k they cost a quarter less.
   */
  context_window: z.number().int().min(100_000).default(200_000),
  /**
   * The independent reviewer of a run's diff: a separate Claude Code process on a stronger model, which sees only the
   * diff, the items' rubrics and a read-only checkout of the base commit.
   */
  review: z
    .object({
      /** for runs with a `must` item */
      must_model: z.string().default('claude-opus-5-5'),
      model: z.string().default('claude-sonnet-5-5'),
      effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('high'),
      /** The part of `max_cost_usd` that is kept for the reviews: more where the reviewer is much dearer than the worker. */
      share: z.number().min(0.1).max(0.9).default(REVIEW_SHARE),
    })
    .prefault({}),
})
export type Worker = z.infer<typeof Worker>

/**
 * `na`: the item doesn't apply to this asset (a single-language site and hreflang), which is not a pass. `manual`:
 * automation can't decide, and the evidence says what a person must look at; it counts in neither X nor Y and never
 * blocks the items that require it (packs/README.md).
 */
export type State = 'pass' | 'fail' | 'error' | 'manual' | 'na'

/**
 * Why an `error` result couldn't be measured, where the engine knows; a result whose cause it can't tell has none, nor
 * does one the checker's own private-address guard refused (that is our rule, never the site). The
 * v1 scan result carries it as `reason` on a `couldnt_measure` finding (engine/contract/sample-result.md), so a host
 * reads it instead of the evidence's wording.
 *
 * - `budget`: an AI-judged item paused because the daily AI budget is spent ("AI checks paused today"), or an item the
 *   scan's host left out of it (`without`), which its evidence says; our limit, not the site.
 * - `refused`: the host refused the checker instead of answering for the page: a 401, 403, 429, 454, 455 or 466, a
 *   firewall's bot challenge, on the home page (or on any page once the home page was refused) a 405 or 406, or a deployment
 *   behind Vercel's sign-in.
 * - `unavailable`: the site didn't serve the page: no answer to a request (a network error, a timeout, a name that
 *   doesn't exist, endless redirects), a server error (5xx), or another error status that isn't a refusal. Not a
 *   temporary failure of our own resolver, and not a browser page that never loaded for a cause the engine can't tell.
 * - `prerequisite`: something the check needs is missing on the checker's side: the asset has no url, repo or local
 *   checkout; a secret the workspace names isn't given; Claude Code isn't installed; PageSpeed Insights needs a key; the
 *   item is incomplete (a browser check without expect or script, an AI-judged item without `cost: model`).
 * - `error`: the check itself failed while measuring: it threw, a service it asks (GitHub, PageSpeed Insights, DNS over
 *   HTTPS) failed, or the AI judge's answer can't be relied on.
 * - `time`: the scan's time limit (`maxSeconds`) ran out before the check finished; our limit, neither the site nor the check.
 * - `excluded`: the check would have had to read a host the checker was told to leave alone (`excludeHosts`), where the site leads, or which
 *   a page asks for something; only where such a list was given. Its evidence never says which.
 */
export const CouldntMeasureReason = z.enum(['budget', 'refused', 'unavailable', 'prerequisite', 'error', 'time', 'excluded'])
export type CouldntMeasureReason = z.infer<typeof CouldntMeasureReason>

const tally = z.number().int().nonnegative()

/**
 * How the scanned site answered one scan, as the scan timed it: what a host needs to tell a slow site, or one that stopped
 * answering, from the scan's own time limit when it ran out. `requests` are the checker's own requests to the scanned
 * page's host (exactly that host): each timed from when it was sent to its response's headers, redirects included, never
 * its wait in the scan's queue, one count for each time it was asked; `timed_out`, those with no response within the
 * 20 s a request gets, which counts our own address lookup and any redirect to another host too; `dropped`, those whose
 * connection was closed or reset (or refused, seen only when the private-address guard's proxy is off). `page_loads`
 * are the browser's loads of that host's pages, each timed to the page's load event, which waits for its files, third
 * parties' included; `timed_out`, those that didn't reach it in 30 s; `dropped`, as for requests. A median is absent
 * when nothing was timed. What the scan's own time limit cut short, and what the guard refused, is in none of them.
 * Strict, as the v1 result is: a key added to it later is a breaking change for strict readers.
 */
export const SiteTiming = z.strictObject({
  requests: z.strictObject({ answered: tally, median_ms: tally.optional(), timed_out: tally, dropped: tally }),
  page_loads: z.strictObject({ loaded: tally, median_ms: tally.optional(), timed_out: tally, dropped: tally }),
})
export type SiteTiming = z.infer<typeof SiteTiming>

/** The most of an address, and of a page's title, that a scan's result carries. Every address is cut the same way, so two of one page still match. */
export const ADDRESS_MAX = 500
export const TITLE_MAX = 200

/**
 * The pages a scan's crawl read, on the v1 result: the crawl that most checks share, never one made for this. All of it is the site's
 * text, to be shown as text. Strict, as the v1 result is.
 */
export const Crawl = z.strictObject({
  /** the most pages it reads */
  limit: z.number().int().positive(),
  pages: z.array(
    z.strictObject({
      /** as asked for */
      url: z.string().max(ADDRESS_MAX),
      /** where it ended up, only where that is another address */
      final: z.string().max(ADDRESS_MAX).optional(),
      /** 0: no answer */
      status: z.number().int().nonnegative(),
      via: z.enum(['home', 'sitemap', 'link']),
      /** the `url` of the page here that links to it, the one with the fewest clicks from the home page; absent for the home page and for one that nothing read links to */
      from: z.string().max(ADDRESS_MAX).optional(),
      /** from `<title>`; absent for what isn't a page of the site */
      title: z.string().max(TITLE_MAX).optional(),
    }),
  ),
})
export type Crawl = z.infer<typeof Crawl>

/** What a journey is after. */
export const JourneyTask = z.enum(['booking', 'price', 'contact'])
export type JourneyTask = z.infer<typeof JourneyTask>

const journeyCount = z.number().int().nonnegative()
const journeyStep = z.number().int().positive()

export const JourneyStepOutcome = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('worked') }),
  z.strictObject({ kind: z.literal('error'), status: journeyCount }),
  /** ours, not the site's: drawn neutral */
  z.strictObject({ kind: z.literal('refused'), by: z.enum(['fence', 'guard', 'network']), rule: z.string().regex(/^[a-z-]+$/) }),
  z.strictObject({ kind: z.literal('dead-end') }),
])
export type JourneyStepOutcome = z.infer<typeof JourneyStepOutcome>

/** A picture of the viewport after a step, and how far down the page it is. */
export const JourneyShot = z.strictObject({ path: z.string().max(ADDRESS_MAX), scroll: z.strictObject({ y: z.number(), height: z.number() }) })
export type JourneyShot = z.infer<typeof JourneyShot>

/** The element acted on, in CSS pixels of the viewport of the picture named. */
export const JourneyTarget = z.strictObject({
  role: z.string().max(TITLE_MAX),
  name: z.string().max(TITLE_MAX),
  box: z.strictObject({ x: z.number().nonnegative(), y: z.number().nonnegative(), w: z.number().positive(), h: z.number().positive() }),
  shot: z.string().max(ADDRESS_MAX),
})

export const JOURNEY_QUOTE_MAX = 200

const proofAt = { run: z.union([z.literal(1), z.literal(2)]), step: journeyStep }
const address = z.string().max(ADDRESS_MAX)
const control = z.string().max(TITLE_MAX)

const quoteProof = z.strictObject({ kind: z.literal('quote'), url: address, text: z.string().max(JOURNEY_QUOTE_MAX), ...proofAt })
const stoppedProofs = [
  z.strictObject({ kind: z.literal('covered'), url: address, control, asks_data: z.literal(true).optional(), ...proofAt }),
  z.strictObject({ kind: z.literal('status'), url: address, status: journeyCount, ...proofAt }),
  z.strictObject({ kind: z.literal('unchanged'), url: address, control, ...proofAt }),
] as const

/** What the program itself confirmed: the model's word alone is never one. */
export const JourneyProof = z.discriminatedUnion('kind', [quoteProof, ...stoppedProofs])
export type JourneyProof = z.infer<typeof JourneyProof>

export const JourneyRun = z.strictObject({
  outcome: z.enum(['reached', 'not_reachable', 'not_measured', 'our_fault']),
  ms: journeyCount,
  quote_refused: z.enum(['short', 'not_on_page', 'repeats_goal']).optional(),
  steps: z.array(
    z.strictObject({
      n: journeyStep,
      from: journeyStep.nullable(),
      kind: z.enum(['open', 'click', 'search', 'read', 'stop']),
      via: z.enum(['link', 'typed', 'redirect']).optional(),
      url: address,
      status: journeyCount.optional(),
      title: z.string().max(TITLE_MAX),
      outcome: JourneyStepOutcome,
      shot: JourneyShot,
      target: JourneyTarget.optional(),
    }),
  ),
})
export type JourneyRun = z.infer<typeof JourneyRun>

const walked = {
  runs: z.array(JourneyRun).max(2),
  cost_usd: z.number().nonnegative().optional(),
  uncounted_usd: z.number().nonnegative().optional(),
}

/**
 * A walk through the site toward one task, on the v1 result: a finding only where both runs ended alike and the program confirmed
 * the proof, never in the score. All text is the site's, to be shown as text. Strict, as the v1 result is.
 */
export const Journey = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('reached'), task: JourneyTask, proof: quoteProof, ...walked }),
  z.strictObject({ state: z.literal('stopped'), task: JourneyTask, proof: z.discriminatedUnion('kind', stoppedProofs), ...walked }),
  z.strictObject({
    state: z.literal('unclear'),
    task: JourneyTask,
    reason: z.enum(['runs_differ', 'no_proof', 'request_refused', 'refused', 'page_moves', 'time', 'budget', 'robots', 'error']),
    ...walked,
  }),
  z.strictObject({
    state: z.literal('not_walked'),
    task: JourneyTask.optional(),
    reason: z.enum(['no_task', 'no_crawl', 'budget', 'prerequisite', 'time', 'refused', 'unavailable', 'error']),
    ...walked,
  }),
])
export type Journey = z.infer<typeof Journey>

/** How many pages a finding names, and what those of all findings together may take as JSON. */
export const FOUND_PAGES_MAX = 20
export const FOUND_PAGES_BYTES = 32 * 1024

/** How many links a finding names, how many pages of each, the most of a link's text, and what all of them together may take as JSON. */
export const LINKS_MAX = 100
export const LINK_PAGES_MAX = 20
export const LINK_TEXT_MAX = 120
export const LINKS_BYTES = 64 * 1024

/** A link that doesn't lead to a page, and where it stands: the site's own text, to be shown as text. */
export const LinkProblem = z.strictObject({
  /** the whole address the link names, without its fragment; not where a redirect led */
  href: z.string().max(ADDRESS_MAX),
  /** what it came to in the end; 0: no answer; for one that redirects ten times or in a loop, what the last request was answered */
  status: z.number().int().nonnegative(),
  /** the pages it stands on, by the `url` the crawl has them under, with its text there; the first ones */
  pages: z.array(z.strictObject({ url: z.string().max(ADDRESS_MAX), text: z.string().max(LINK_TEXT_MAX) })).max(LINK_PAGES_MAX),
  /** on how many pages it stands in all */
  pages_total: z.number().int().positive(),
})
export type LinkProblem = z.infer<typeof LinkProblem>

/**
 * Why a result is what it is, where its state alone doesn't say: for an `error`, why it couldn't be measured
 * (CouldntMeasureReason); `jurisdiction`, an `na` because the item's jurisdiction wasn't detected on the site.
 */
export type Reason = CouldntMeasureReason | 'jurisdiction'

/** One thing a check counted against the asset: a file, and the rule or measure it broke there. */
export interface Finding {
  file: string
  /** the measure within the item (`complexity`, `max-lines`); one item may count several */
  rule?: string
  line?: number
}

export const HomeAnswer = z.object({ status: z.number().int().nonnegative(), refusal: z.boolean() })
export type HomeAnswer = z.infer<typeof HomeAnswer>

export interface Outcome {
  state: State
  evidence: string
  /** What a failing check counted, file by file: the ratchet (`ratchet: true`) compares them with the repo's baseline. */
  findings?: Finding[]
  /** What the model calls behind it cost (USD), as Claude Code reported it: an AI check's spend. */
  cost_usd?: number
  /**
   * On a scan: the share of the budget (USD) of the AI judges that never said what they cost (stopped by the time limit,
   * or answering nothing readable), beside `cost_usd` and not in it. The scan's budget is charged it, and a host that sums
   * spend adds it. What they really cost is unknown: usually less, and a little more at worst, since Claude Code checks
   * its limit between responses and can end over it by one.
   */
  uncounted_usd?: number
  /** Why, where the state alone doesn't say (see Reason). */
  reason?: Reason
  /**
   * On a check that judged the home page's answer itself (ai-visibility/reachable): the status the host answered, and
   * whether it is a refusal hosts are known to give (`knownRefusal`) or an error of the site's own.
   */
  answer?: HomeAnswer
  /**
   * On a failing check: the pages it held something against, by the `url` the crawl has them under, the ones the evidence names first
   * (`pagesFound`). Absent when what failed is the whole site's, or the check doesn't say.
   */
  pages?: string[]
  /** How many there are, only where `pages` doesn't hold them all. */
  pages_total?: number
  /** On a failing check of links: those that lead to no page, the ones the evidence names first (`linksFound` holds them to their limits). */
  links?: LinkProblem[]
  /** How many there are, with those that `links` leaves out. */
  links_total?: number
  /** For an item that names jurisdictions: where the site's business was detected, and from what (R3). */
  jurisdiction?: string
}

export interface Result extends Outcome {
  business: string
  asset: string
  /** `pack/item` */
  item: string
  item_version: number
  checked_at: string
  ms: number
}

/** One reviewer's verdict on a run's diff, through its `review` tool. */
export interface Review {
  attempt: number
  model: string
  /** `error`: the reviewer gave no verdict (it crashed, or never called the tool); the run is left unreviewed. */
  verdict: 'accept' | 'reject' | 'error'
  reasons: { rule: string; file?: string; line?: number; why: string }[]
  /** The head commit it reviewed. */
  sha: string
  at: string
  cost_usd?: number
  /** What it may have cost at most, when it ran and never said. */
  uncounted_usd?: number
  error?: string
}

/** A proposal for a person instead of code: for `fix: propose` items, a layer this repo doesn't own, or a second reject. */
export interface ProposalRef {
  reason: 'propose' | 'layer' | 'rejected'
  /** `proposal.md` in the run's folder. */
  file: string
  summary: string
}

/**
 * How a run ended for its items: `accepted` (the check passes and the reviewer accepted the diff), `unreviewed` (it
 * passed but had no review, or the reviewer gave no verdict), `rejected` (a reject the worker didn't get past), or
 * `proposal` (a proposal for a person, no code to merge).
 */
export type RunOutcome = 'accepted' | 'unreviewed' | 'rejected' | 'proposal'

/** One fix run, as `standards fix` records it in `.state/runs/<id>/run.json`. */
export interface RunRecord {
  /** `propose`: the worker investigates and files a proposal, and changes no code. */
  mode?: 'fix' | 'propose'
  /** The commit the worktree started from: what the reviewer reads and diffs against. */
  base_sha?: string
  /** The worker's context note (`context.md`), written before any edit. */
  context?: string
  reviews?: Review[]
  outcome?: RunOutcome
  proposal?: ProposalRef
  review_cost_usd?: number
  /** What each round cost (USD): the worker's part, and its review's when it had one. A part that never said its cost is left out here and counts in `uncounted_usd`. */
  spent?: { worker_usd?: number; review_usd?: number }[]
  /** What its AI-judged checks cost (USD), all rounds and the look before the run when its caller had one; a judge that never said counts with all it was given. */
  check_cost_usd?: number
  /** The most that can have been spent beside the costs above (USD), by parts that never said what they cost: a worker that was stopped, a review that died. */
  uncounted_usd?: number
  /** The run ended because its worker's `max_cost_usd` was reached, or because another round didn't fit in what was left. */
  max_cost_reached?: true
  /** What it is doing now; left out once it ended. */
  stage?: 'working' | 'checking' | 'reviewing'
  id: string
  business: string
  asset: string
  /** `pack/item` */
  items: string[]
  worker: string
  model: string
  branch: string
  worktree: string
  /** The asset's folder in the worktree, in a repo that holds more than it (`frontend/apps/www`). */
  app_dir?: string
  started_at: string
  finished_at?: string
  /** Left out while it runs. */
  ms?: number
  state: 'running' | 'done' | 'failed' | 'stopped'
  pr?: { url: string; number: number; state: 'open' | 'merged' | 'closed'; draft?: boolean }
  /** How the worktree got its dependencies; left out when it has no lockfile. */
  setup?: { command: string; ok: boolean; error?: string; note?: string; dir?: string }
  /** The run's items checked on the PR's preview deployment. */
  preview?: Preview
  cost_usd?: number
  session_id?: string
  /** Why it failed or stopped. */
  error?: string
  /** What the worker said it did, through the `finish` tool. */
  summary?: string
  /** What a person must provide before the PR can merge, through the `finish` tool. The PR is then a draft. */
  missing?: string[]
  /** The run's items all passed on the PR's preview; false when some still failed after the last round; left out when nothing could be checked. */
  verified?: boolean
  /** Items still failing on the preview when the run ended. */
  unverified?: string[]
  /** How many times the worker was sent back because an item still failed on the preview. */
  rounds?: number
}

/** The run's items checked on the preview deployment of the PR's head commit. */
export interface Preview {
  /** The head commit the preview was looked up for. */
  sha: string
  checked_at: string
  /** Left out when there is no preview deployment (yet). */
  url?: string
  results: Result[]
  /** Why nothing was checked: no deployment yet, or a protected one. */
  note?: string
  /** Items only production can show (`preview: false`), left to the checks after the merge. */
  skipped?: string[]
}
