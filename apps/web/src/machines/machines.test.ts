import { beforeEach, expect, test } from 'bun:test'
import { type Db, memoryDb, schema } from '../db/index.ts'
import {
  decidePairing,
  heartbeat,
  machineByToken,
  machinesOf,
  normalizeCode,
  PAIRING_TTL_MS,
  pollPairing,
  removeWorker,
  revokeMachine,
  saveWorker,
  startPairing,
  workersOf,
} from './index.ts'

let db: Db
beforeEach(async () => {
  db = await memoryDb()
  for (const id of ['me', 'other']) await db.insert(schema.user).values({ id, name: id, email: `${id}@example.com` })
})

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 6, 12, 0, seconds))

/** A machine of `me`, paired the way a runner does it. */
async function paired(name = 'laptop') {
  const started = await startPairing(db, { name, platform: 'darwin' }, at(0))
  await decidePairing(db, 'me', started.userCode, true, at(1), started.userCode)
  const result = await pollPairing(db, started.deviceCode, at(10))
  if (result.status !== 'approved') throw new Error(result.status)
  return result
}

test('a runner pairs: pending until approved, then its token once, and the code is spent', async () => {
  const started = await startPairing(db, { name: 'laptop', platform: 'darwin' }, at(0))
  expect(started.userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
  expect(await pollPairing(db, started.deviceCode, at(5))).toEqual({ status: 'pending' })
  expect(await pollPairing(db, started.deviceCode, at(6))).toEqual({ status: 'slow_down' })
  // A link can't connect it alone: the code is typed, as the terminal shows it.
  await expect(decidePairing(db, 'me', started.userCode, true, at(7))).rejects.toThrow(/type the code/)
  await expect(decidePairing(db, 'me', started.userCode, true, at(7), 'WXYZ-2345')).rejects.toThrow(/type the code/)
  await decidePairing(db, 'me', started.userCode, true, at(7), started.userCode.toLowerCase().replace('-', ' '))
  await expect(decidePairing(db, 'other', started.userCode, false, at(8))).rejects.toThrow(/isn’t waiting/)
  const approved = await pollPairing(db, started.deviceCode, at(12))
  expect(approved).toMatchObject({ status: 'approved', userId: 'me' })
  if (approved.status !== 'approved') return
  expect(approved.token).toMatch(/^jsr_/)
  expect(await pollPairing(db, started.deviceCode, at(20))).toEqual({ status: 'expired' })
  // Only the hash is kept.
  expect(JSON.stringify(await db.select().from(schema.machine))).not.toContain(approved.token)
  expect((await machineByToken(db, `Bearer ${approved.token}`))?.userId).toBe('me')
  expect(await machineByToken(db, 'Bearer jsr_not-a-real-token-at-all-000')).toBeUndefined()
})

test('a denied or expired code gives no token; bad input is refused', async () => {
  const denied = await startPairing(db, { name: 'x', platform: 'linux' }, at(0))
  await decidePairing(db, 'me', denied.userCode, false, at(1))
  expect(await pollPairing(db, denied.deviceCode, at(10))).toEqual({ status: 'denied' })
  const late = await startPairing(db, { name: 'y', platform: 'linux' }, at(0))
  expect(decidePairing(db, 'me', late.userCode, true, new Date(at(0).getTime() + PAIRING_TTL_MS + 1), late.userCode)).rejects.toThrow(/isn’t waiting/)
  expect(await pollPairing(db, late.deviceCode, new Date(at(0).getTime() + PAIRING_TTL_MS + 1))).toEqual({ status: 'expired' })
  expect(startPairing(db, { name: '', platform: 'darwin' })).rejects.toThrow(/name/)
  expect(startPairing(db, { name: 'z', platform: 'beos' })).rejects.toThrow(/platform/)
  expect(normalizeCode('abcd2345')).toBe('ABCD-2345')
  expect(normalizeCode('abc')).toBeUndefined()
})

test('a heartbeat records what the machine has and answers with its presets: a first one gets the default', async () => {
  const { machineId, token } = await paired()
  const row = (await machineByToken(db, `Bearer ${token}`))!
  const answer = await heartbeat(
    db,
    row,
    {
      version: '0.1.0',
      profiles: [
        { configDir: '~/.claude-work', label: 'work', signedIn: false },
        { configDir: '~/.claude', label: 'default', signedIn: true, account: 'me@example.com' },
      ],
      checkouts: [{ repo: 'acme/www', path: '~/Projects/acme/www' }],
    },
    at(30),
  )
  expect(answer).toMatchObject({ machineId, pollAfter: 30, workers: [{ id: 'default', profile: '~/.claude', permissionMode: 'acceptEdits' }] })
  const [mine] = await machinesOf(db, 'me', at(60))
  expect(mine).toMatchObject({ name: 'laptop', online: true, version: '0.1.0', checkouts: [{ repo: 'acme/www' }] })
  expect((await machinesOf(db, 'me', at(60 * 10)))[0]?.online).toBe(false)
  expect(heartbeat(db, row, { profiles: 'nope' })).rejects.toThrow()
})

test('presets: only on your own machine, never bypassing permissions; a revoked machine’s token stops working', async () => {
  const { machineId, token } = await paired()
  await heartbeat(db, (await machineByToken(db, `Bearer ${token}`))!, { profiles: [{ configDir: '~/.claude', label: 'default', signedIn: true }] })
  await removeWorker(db, 'me', machineId, 'default')
  const preset = { id: 'careful', label: 'Careful', profile: '~/.claude', model: 'opus', effort: 'high', permissionMode: 'manual', allow: ['Bash(bun test:*)'] }
  await saveWorker(db, 'me', machineId, preset)
  await expect(saveWorker(db, 'me', machineId, { ...preset, profile: '~/.claude-elsewhere' })).rejects.toThrow(/reported/)
  await expect(saveWorker(db, 'me', machineId, { ...preset, allow: ['Bash'] })).rejects.toThrow()
  await expect(saveWorker(db, 'me', machineId, { ...preset, allow: ['Bash(*)'] })).rejects.toThrow()
  // Removing every preset sticks: the next heartbeat brings no default back.
  await heartbeat(db, (await machineByToken(db, `Bearer ${token}`))!, { profiles: [{ configDir: '~/.claude', label: 'default', signedIn: true }] })
  expect((await workersOf(db, machineId)).map(w => w.id)).toEqual(['careful'])
  expect((await workersOf(db, machineId)).map(w => w.id)).toEqual(['careful'])
  // Bypass may be chosen here; only the machine's own opt-in lets it run unchecked there (the runner enforces that).
  await saveWorker(db, 'me', machineId, { ...preset, id: 'unchecked', permissionMode: 'bypassPermissions' })
  expect((await workersOf(db, machineId)).find(w => w.id === 'unchecked')?.permissionMode).toBe('bypassPermissions')
  await removeWorker(db, 'me', machineId, 'unchecked')
  await expect(saveWorker(db, 'me', machineId, { ...preset, id: 'Bad Id' })).rejects.toThrow()
  await expect(saveWorker(db, 'other', machineId, preset)).rejects.toThrow(/no such machine/)
  await removeWorker(db, 'me', machineId, 'careful')
  expect(await workersOf(db, machineId)).toEqual([])
  await revokeMachine(db, 'other', machineId)
  expect(await machineByToken(db, `Bearer ${token}`)).toBeDefined()
  await revokeMachine(db, 'me', machineId)
  expect(await machineByToken(db, `Bearer ${token}`)).toBeUndefined()
  expect(await machinesOf(db, 'me')).toEqual([])
})

test('one address asks for a handful of codes at a time', async () => {
  for (let i = 0; i < 10; i++) await startPairing(db, { name: `m${i}`, platform: 'linux', address: '203.0.113.9' }, at(0))
  await expect(startPairing(db, { name: 'one more', platform: 'linux', address: '203.0.113.9' }, at(1))).rejects.toThrow(/too many/)
  expect((await startPairing(db, { name: 'elsewhere', platform: 'linux', address: '198.51.100.1' }, at(1))).userCode).toBeString()
})
