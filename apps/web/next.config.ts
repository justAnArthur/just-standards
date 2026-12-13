import type { NextConfig } from 'next'
import { withWorkflow } from 'workflow/next'

const config: NextConfig = {
  // PGlite (local development and tests) loads its own WebAssembly; don't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
  // The engine ships TypeScript (`just-standards`, its CLI, workspace, guard and env entries): Next compiles it.
  transpilePackages: ['just-standards'],
  // no `x-powered-by: Next.js`: the software isn't the visitor's business
  poweredByHeader: false,
  // On every response: HTTPS only from the first visit on (two years; includeSubDomains and preload are the domain
  // owner's call), no MIME sniffing, no framing by other sites, and no powerful browser features nobody uses here.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ]
  },
  experimental: {
    // an address no route matches gets the site's own styled not-found page (app/global-not-found.tsx): there is no
    // root layout above the site's and the app's
    globalNotFound: true,
    // The Turbopack dev cache grows by gigabytes; keep it off.
    turbopackFileSystemCacheForDev: false,
  },
}

// Vercel Workflow: one durable workflow per check run (src/execution/workflow.ts).
export default withWorkflow(config)
