// The planted sites, served on loopback by the tests. Test-only: `files` of package.json leaves `fixtures` out.
import { join, resolve, sep } from 'node:path'

/** The file a path names under this folder; nothing outside it is served. */
export async function fixture(pathname: string) {
  const path = resolve(import.meta.dir, `.${pathname}`)
  const file = Bun.file(path)
  return path.startsWith(`${import.meta.dir}${sep}`) && path !== join(import.meta.dir, 'server.ts') && (await file.exists())
    ? new Response(file)
    : new Response('not found', { status: 404 })
}
