import type { NextConfig } from 'next'
import { withWorkflow } from 'workflow/next'

const config: NextConfig = {
  // PGlite (local development and tests) loads its own WebAssembly; don't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
  experimental: {
    // The Turbopack dev cache grows by gigabytes; keep it off.
    turbopackFileSystemCacheForDev: false,
  },
}

// Vercel Workflow: one durable workflow per check run (src/execution/workflow.ts).
export default withWorkflow(config)
