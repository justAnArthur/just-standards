// A site let in with its bypass secret whose home page opens a window of its own as it loads, through `standards check`.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserAvailable } from 'just-standards/sdk/testing/browser'
import { loopback } from 'just-standards/sdk/testing/loopback'

const CLI = join(import.meta.dir, 'standards.ts')
const hasBrowser = await browserAvailable('a pop-up')
const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

test.skipIf(!hasBrowser)(
  "a pop-up of the site's takes nothing down: every item has its result, and they are saved",
  async () => {
    let opened = 0
    const site = loopback({
      fetch(request) {
        if (request.headers.get('x-standards-check') !== 'acme-secret') return new Response('no', { status: 403 })
        const { pathname } = new URL(request.url)
        if (pathname === '/popup') opened++
        const script = pathname === '/' ? "<script>addEventListener('load', () => open('/popup', '_blank', 'width=300,height=300'))</script>" : ''
        return new Response(`<!doctype html><html lang="en"><head><title>Cars</title></head><body><h1>Cars</h1>${script}</body></html>`, {
          headers: { 'content-type': 'text/html' },
        })
      },
    })
    try {
      const dir = await mkdtemp(join(tmpdir(), 'standards-popup-'))
      dirs.push(dir)
      const url = `http://localhost:${site.port}/`
      await Bun.write(join(dir, 'secrets.yml'), 'acme-bypass: acme-secret\n')
      const packs = ['ai-visibility', 'accessibility', 'seo']
      const assets = [{ id: 'www', kind: 'website', url, check_bypass: 'acme-bypass' }]
      await Bun.write(join(dir, 'businesses/acme.yml'), JSON.stringify({ id: 'acme', name: 'Acme', packs, assets }))
      const items = ['ai-visibility/reachable', 'accessibility/contrast', 'seo/one-h1']
      const proc = Bun.spawn([process.execPath, CLI, 'check', 'acme', '--json', '--workspace', dir, ...items.flatMap(item => ['--item', item])], {
        env: { ...process.env, STANDARDS_PRIVATE_HOSTS: 'localhost', STANDARDS_SITE_GAP_MS: '0' },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
      expect(opened).toBeGreaterThan(0)
      const results = stdout
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as { item: string; state: string })
      expect(results.map(({ item, state }) => `${item} ${state}`).sort()).toEqual([
        'accessibility/contrast pass',
        'ai-visibility/reachable manual',
        'seo/one-h1 pass',
      ])
      expect(Object.keys((await Bun.file(join(dir, '.state/results/acme.json')).json()) as object)).toHaveLength(3)
    } finally {
      site.stop(true)
    }
  },
  90_000,
)
