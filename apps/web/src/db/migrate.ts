// `bun src/db/migrate.ts`: applies the migrations to DATABASE_URL (the unpooled one when Neon gives it). Runs before
// each Vercel build, so every preview's Neon branch has the schema of its commit.
import { applyAliases, defaultPacks } from '../catalog/index.ts'
import { env } from '../env/index.ts'
import { connect, migrate } from './index.ts'

const e = env()
const url = e.DATABASE_URL_UNPOOLED ?? e.DATABASE_URL
const database = await connect(url)
await migrate(database, url)
// Items that moved between packs: stored keys follow them (idempotent).
const renamed = await applyAliases(database, defaultPacks())
console.log(`migrated ${url.replace(/\/\/[^@]*@/, '//')}; renamed ${JSON.stringify(renamed)}`)
process.exit(0)
