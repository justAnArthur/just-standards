import { expect, test } from 'bun:test'
import { Glob } from 'bun'

// An alias makes every business that adopts the old key's pack get the item. A national item (one whose jurisdictions
// leave out the EU) reached through an EU-wide pack's old key would assume a country's law the site was never
// detected under, so a national item may only carry old keys of its own pack.
test('no national item carries an old key of another pack', async () => {
  const leaks: string[] = []
  for await (const path of new Glob('packs/*/items/*/item.yml').scan('.')) {
    const pack = path.split('/')[1] as string
    const item = Bun.YAML.parse(await Bun.file(path).text()) as { id: string; aliases?: string[]; jurisdictions?: string[] }
    if (!item.jurisdictions || item.jurisdictions.includes('eu')) continue
    for (const alias of item.aliases ?? []) if (!alias.startsWith(`${pack}/`)) leaks.push(`${pack}/${item.id} ← ${alias}`)
  }
  expect(leaks).toEqual([])
})
