// Secrets an asset names (a Vercel bypass, a site's check bypass): read from the environment a sandbox run hands the
// engine, else from the workspace's git-ignored `secrets.yml`. Only the engine's code reads them: `hostEnv` and
// `toolEnv` keep them from every program it starts.
import { join } from 'node:path'
import { secretFromEnv, secretVar } from '../env/index.ts'
import { ConfigError } from './load.ts'

/** A secret named `name`: STANDARDS_SECRET_<NAME> when set, else the value in the workspace's `secrets.yml`, a flat map. */
export async function secretOf(wsDir: string | undefined, name: string) {
  const fromEnv = secretFromEnv(name)
  if (fromEnv) return fromEnv
  const file = wsDir ? Bun.file(join(wsDir, 'secrets.yml')) : undefined
  const secrets = file && (await file.exists()) ? (Bun.YAML.parse(await file.text()) as Record<string, unknown> | null) : null
  const value = secrets?.[name]
  if (typeof value !== 'string' || !value)
    throw new ConfigError(`no secret ${name}: set ${secretVar(name)}${wsDir ? ` or put it in ${join(wsDir, 'secrets.yml')}` : ''}`)
  return value
}
