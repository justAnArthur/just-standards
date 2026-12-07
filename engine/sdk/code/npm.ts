// The npm registry: a package's latest release, from STANDARDS_NPM_REGISTRY (npmjs.org unless set).
import { get } from '../../core/checks/index.ts'
import { env } from '../../core/env/index.ts'

const latest = new Map<string, Promise<string>>()

/** The version `name`'s `latest` dist-tag points at, read once per process; rejects when the registry can't say. */
export function npmLatest(name: string): Promise<string> {
  let version = latest.get(name)
  if (!version) {
    version = get(`${env().STANDARDS_NPM_REGISTRY}/${name}/latest`).then(async response => {
      if (!response.ok) throw new Error(`the npm registry answered ${response.status} for ${name}/latest`)
      return ((await response.json()) as { version: string }).version
    })
    // a failure is not remembered: the next check asks again
    version.catch(() => latest.delete(name))
    latest.set(name, version)
  }
  return version
}
