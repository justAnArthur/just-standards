// What a test reads to see that a met item still names what a person checks.

/** The item's `manual:` list, from its item.yml. */
export async function manualOf(dir: string): Promise<string[]> {
  const item = Bun.YAML.parse(await Bun.file(`${dir}/item.yml`).text()) as { manual?: string[] }
  return item.manual ?? []
}
