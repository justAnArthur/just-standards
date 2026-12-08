// `bun src/db/migrate.ts`: applies the migrations to DATABASE_URL (the unpooled one when Neon gives it). Runs before
// each Vercel build. A preview migrates only with PREVIEW_DB_BRANCHED=1 (its own Neon branch): otherwise it would
// migrate production's database under production's code.
import { env, mayMigrate } from '../env/index.ts'
import { connect, migrate } from './index.ts'

const e = env()
if (!mayMigrate(e)) {
  console.log('preview shares the production database: not migrating')
  process.exit(0)
}
const url = e.DATABASE_URL_UNPOOLED ?? e.DATABASE_URL
await migrate(await connect(url), url)
console.log(`migrated ${url.replace(/\/\/[^@]*@/, '//')}`)
process.exit(0)
