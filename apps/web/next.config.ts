import type { NextConfig } from 'next'

const config: NextConfig = {
  // PGlite (local development and tests) loads its own WebAssembly; don't bundle it.
  serverExternalPackages: ['@electric-sql/pglite'],
  experimental: {
    // The Turbopack dev cache grows by gigabytes; keep it off.
    turbopackFileSystemCacheForDev: false,
  },
}

export default config
