// `bun src/db/migrate.ts`: applies the migrations to DATABASE_URL (the unpooled one when Neon gives it). Runs before
// each Vercel build, so every preview's Neon branch has the schema of its commit.
import { env } from '../env/index.ts'
import { connect, migrate } from './index.ts'

const e = env()
const url = e.DATABASE_URL_UNPOOLED ?? e.DATABASE_URL
await migrate(await connect(url), url)
console.log(`migrated ${url.replace(/\/\/[^@]*@/, '//')}`)
process.exit(0)
