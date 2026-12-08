// `bun src/catalog/rename-stored.ts`: after the migrations (vercel-build), stored keys follow the items that moved
// between packs (applyAliases; idempotent).
import { connect } from '../db/index.ts'
import { env, mayMigrate } from '../env/index.ts'
import { defaultPacks } from './index.ts'
import { applyAliases } from './rename.ts'

const e = env()
if (!mayMigrate(e)) {
  console.log('preview shares the production database: not renaming')
  process.exit(0)
}
const renamed = await applyAliases(await connect(e.DATABASE_URL_UNPOOLED ?? e.DATABASE_URL), defaultPacks())
console.log(`renamed ${JSON.stringify(renamed)}`)
process.exit(0)
