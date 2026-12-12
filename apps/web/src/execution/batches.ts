// How one asset's items are split into batches, each a workflow step with its own sandbox, so no step runs past a
// Hobby Function's 300 s.
//
// The weights are seconds of a step, estimated from runs of the engine on this business's assets on a laptop (18
// cores), scaled to a 2-vCPU sandbox (x2.5) and divided by how well an item runs alongside the engine's other five:
//   utegsk/camasys at frontend/apps/www (a pnpm monorepo, 378 TS files, 14k commits), 33 repo cells in 25 s:
//     lint, typecheck and lint-rules 15 s together (one ESLint and tsc run, CPU-bound); secrets-history 30 s (gitleaks
//     over the full history, CPU-bound); deps-current 5 s; license 2 s; the other 26 under 1 s each. The clone took 5 s
//     shallow, 9 s full; the install (pnpm, 2.8 GB) 16 s with a warm store, which `prepare` does once per asset.
//   infinityforwarding.eu, 69 website cells in 96 s (499 s of item time, so about 5 at once): browser items 22 s
//     median, 42 s at most; html-valid 35 s; seo/indexable 27 s; an AI judge (claude -p) 14 to 20 s; most scripts 2 s.
// A batch holds BATCH_S of weight, well under the 240 s a step has after booting its sandbox: the estimates are rough.

/** The weight a batch holds, in estimated seconds of its step. */
export const BATCH_S = 150

/** By check kind, for an item without a weight of its own. */
const KIND_S: Record<string, number> = { browser: 12, crawl: 4, psi: 15, http: 1, github: 2, repo: 2, script: 2 }
const UNKNOWN_S = 4

/** Items measured apart from their kind. */
const ITEM_S: Record<string, number> = {
  // one ESLint and tsc run for the three (see TOGETHER), on 2 vCPUs
  'code-quality/lint': 40,
  'code-quality/typecheck': 0,
  'code-quality/lint-rules': 0,
  // gitleaks over every commit, after mirroring the clone
  'security-source/secrets-history': 85,
  'code-quality/duplication': 10,
  'code-quality/deps-current': 6,
  'security-source/vulns': 4,
  'content/html-valid': 18,
  'seo/indexable': 14,
  'performance/third-party': 21,
  'performance/page-weight': 19,
  'performance/modern-images': 18,
  // the AI judges: claude -p per page set
  'content/hero': 10,
  'content/promo-freshness': 10,
  'i18n/copy-language': 10,
  'lawful-eu/company': 10,
  'lawful-sk/adr': 10,
}

/** Items that share one piece of work in the engine's process: always in the same batch. */
const TOGETHER = [['code-quality/lint', 'code-quality/typecheck', 'code-quality/lint-rules']]

export const weightOf = (item: string, kind?: string) => ITEM_S[item] ?? (kind ? (KIND_S[kind] ?? UNKNOWN_S) : UNKNOWN_S)

/**
 * The asset's items in batches of at most `budget` (an item heavier than that alone): heaviest first, each into the
 * first batch it fits (first-fit decreasing), items in TOGETHER kept as one. `kinds` maps an item to its check kind.
 */
export function batchesOf(items: string[], kinds: ReadonlyMap<string, string | undefined> = new Map(), budget = BATCH_S): string[][] {
  const unique = [...new Set(items)]
  const groups: { items: string[]; weight: number }[] = []
  const grouped = new Set<string>()
  for (const together of TOGETHER) {
    const present = together.filter(item => unique.includes(item))
    if (present.length < 2) continue
    present.forEach(item => grouped.add(item))
    groups.push({ items: present, weight: present.reduce((sum, item) => sum + weightOf(item, kinds.get(item)), 0) })
  }
  for (const item of unique) if (!grouped.has(item)) groups.push({ items: [item], weight: weightOf(item, kinds.get(item)) })
  groups.sort((a, b) => b.weight - a.weight)
  const batches: { items: string[]; weight: number }[] = []
  for (const group of groups) {
    const fits = batches.find(batch => batch.weight + group.weight <= budget)
    if (fits) {
      fits.items.push(...group.items)
      fits.weight += group.weight
    } else batches.push({ items: [...group.items], weight: group.weight })
  }
  return batches.map(batch => batch.items)
}
