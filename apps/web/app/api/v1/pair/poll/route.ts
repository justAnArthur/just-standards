import { and, eq, sql } from 'drizzle-orm'
import { db, schema } from '../../../../../src/db/index.ts'
import { pollPairing } from '../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

const STATUS = { pending: 202, slow_down: 429, denied: 403, expired: 410, approved: 200 } as const

/** The runner's poll: pending until a person approves, then the machine's token, once. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const database = await db()
  const result = await pollPairing(database, body.deviceCode)
  if (result.status !== 'approved') return Response.json({ status: result.status }, { status: STATUS[result.status] })
  const [owner] = await database
    .select({ login: schema.githubUser.login })
    .from(schema.account)
    .innerJoin(schema.githubUser, eq(schema.githubUser.id, sql<number>`cast(${schema.account.accountId} as bigint)`))
    .where(and(eq(schema.account.userId, result.userId), eq(schema.account.providerId, 'github')))
  const [person] = owner ? [] : await database.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, result.userId))
  return Response.json({ status: 'approved', token: result.token, machineId: result.machineId, owner: owner?.login ?? person?.name ?? 'you' })
}
