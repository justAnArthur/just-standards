// `bun scripts/github-app.ts --url https://<production host> [--org utegsk] [--name just-standards]`
//
// Registers the GitHub App through GitHub's manifest flow: opens a page on localhost that sends the manifest to
// GitHub, you click "Create GitHub App", GitHub sends you back here, and the App's credentials are written to
// apps/web/.env.local (gitignored), never printed. Push them to Vercel with the commands it prints.
import { parseArgs } from 'node:util'
import { randomBytes } from 'node:crypto'
import { appendFile, chmod } from 'node:fs/promises'
import { join } from 'node:path'

const { values } = parseArgs({ options: { url: { type: 'string' }, org: { type: 'string' }, name: { type: 'string', default: 'just-standards' } } })
if (!values.url) throw new Error('give --url, the production origin, e.g. --url https://just-standards.vercel.app')
const origin = new URL(values.url).origin
const port = 3999
const local = `http://127.0.0.1:${port}`
/** Ties GitHub's redirect to this run: a code arriving without it is refused. */
const state = randomBytes(16).toString('hex')

/**
 * What the App may do. Phases 1–3 only read; contents and pull requests become write in phase 7, when fix runs merge
 * (each installation re-approves then). No account permissions such as email addresses: GitHub's manifest refuses
 * them, and sign-in falls back to the noreply email.
 */
export const manifest = {
  name: values.name,
  url: origin,
  description: 'Checks your sites and repos against packs of standards; a failing cell goes to Claude Code as a pull request.',
  public: false,
  callback_urls: [`${origin}/api/auth/callback/github`, 'http://localhost:3000/api/auth/callback/github'],
  request_oauth_on_install: false,
  setup_url: `${origin}/onboarding/repos`,
  setup_on_update: true,
  redirect_url: `${local}/done`,
  hook_attributes: { url: `${origin}/api/github/webhook`, active: true },
  default_permissions: {
    metadata: 'read',
    contents: 'read',
    pull_requests: 'read',
    checks: 'read',
    actions: 'read',
    deployments: 'read',
    statuses: 'read',
    members: 'read',
    // a repo's private npm packages on GitHub Packages, for code-quality/deps-current and the install before tsc
    packages: 'read',
  },
  default_events: ['push', 'pull_request', 'repository', 'deployment_status'],
}

const target = values.org ? `https://github.com/organizations/${values.org}/settings/apps/new` : 'https://github.com/settings/apps/new'
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const page = `<!doctype html><meta charset="utf-8"><title>Register the GitHub App</title>
<form method="post" action="${target}?state=${state}"><input type="hidden" name="manifest" value="${escape(JSON.stringify(manifest))}">
<p>Registers <b>${escape(manifest.name)}</b> for ${escape(origin)}${values.org ? ` on ${escape(values.org)}` : ''}.</p><button>Continue to GitHub</button></form>`

interface Conversion {
  id: number
  slug: string
  client_id: string
  client_secret: string
  webhook_secret: string
  pem: string
  html_url: string
}

const server = Bun.serve({
  port,
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/') return new Response(page, { headers: { 'content-type': 'text/html' } })
    if (url.pathname !== '/done') return new Response('not found', { status: 404 })
    if (url.searchParams.get('state') !== state) return new Response('this redirect is not from this run', { status: 400 })
    const code = url.searchParams.get('code')
    if (!code) return new Response('GitHub sent no code', { status: 400 })
    const response = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
      method: 'POST',
      headers: { accept: 'application/vnd.github+json' },
    })
    if (!response.ok) return new Response(`GitHub refused the code: ${response.status} ${await response.text()}`, { status: 502 })
    const app = (await response.json()) as Conversion
    const lines = [
      `# The GitHub App ${app.slug} (${app.html_url}), registered ${new Date().toISOString()}`,
      `GITHUB_APP_ID=${app.id}`,
      `GITHUB_APP_SLUG=${app.slug}`,
      `GITHUB_APP_CLIENT_ID=${app.client_id}`,
      `GITHUB_APP_CLIENT_SECRET=${app.client_secret}`,
      `GITHUB_APP_WEBHOOK_SECRET=${app.webhook_secret}`,
      `GITHUB_APP_PRIVATE_KEY="${app.pem.trim().replace(/\n/g, '\\n')}"`,
      '',
    ]
    const file = join(import.meta.dir, '..', '.env.local')
    await appendFile(file, lines.join('\n'), { mode: 0o600 })
    await chmod(file, 0o600)
    console.log(`Registered ${app.html_url}; its credentials are in ${file}.`)
    console.log('Push them to Vercel (all environments): bun scripts/vercel-env.ts')
    setTimeout(() => server.stop(), 500)
    return new Response(`Registered ${app.slug}. Its credentials are in apps/web/.env.local. You can close this tab.`)
  },
})
console.log(`Open ${local} and press "Continue to GitHub".`)
Bun.spawn(['open', local])
