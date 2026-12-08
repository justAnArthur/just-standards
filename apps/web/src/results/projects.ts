// The grid's rows by project: each repo with the websites added under it in setup, and the websites of no repo last.

/** One group of grid rows. */
export interface Project {
  /** The repo's asset id (slug); none for the websites of no repo. */
  repo?: string
  /** What the group is called: the repo asset's name, or "Other websites". */
  name: string
  /** Asset ids (slugs), the repo first, then its websites by name. */
  assets: string[]
}

/** What grouping needs of an asset row: `parentId` is the repo asset a website was added under. */
export interface ProjectAsset {
  id: string
  slug: string
  kind: 'repo' | 'website'
  name: string
  parentId: string | null
}

export const OTHER_WEBSITES = 'Other websites'

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true })

/**
 * The assets as projects: every repo by name, each with the websites whose `parentId` is that repo, by name; the
 * websites with no repo (none set, or one not among these) in one group at the end.
 */
export function projectsOf(assets: ProjectAsset[]): Project[] {
  const repos = assets.filter(asset => asset.kind === 'repo').sort(byName)
  const websites = assets.filter(asset => asset.kind === 'website').sort(byName)
  const repoIds = new Set(repos.map(repo => repo.id))
  const projects: Project[] = repos.map(repo => ({
    repo: repo.slug,
    name: repo.name,
    assets: [repo.slug, ...websites.filter(site => site.parentId === repo.id).map(site => site.slug)],
  }))
  const orphans = websites.filter(site => !site.parentId || !repoIds.has(site.parentId))
  if (orphans.length) projects.push({ name: OTHER_WEBSITES, assets: orphans.map(site => site.slug) })
  return projects
}
