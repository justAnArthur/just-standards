'use server'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { start } from 'workflow/api'
import { auth, currentUser, githubToken } from '../../src/auth/index.ts'
import { ZodError, z } from 'zod'
import {
  addPackSource,
  addWebsite,
  addWebsiteBusiness,
  adoptionOf,
  assetsOf,
  businessesOf,
  businessFor,
  clearCheckBypass,
  inviteMember,
  liftWaiver,
  setWaiver,
  pickRepos,
  refreshPackSource,
  removePackSource,
  removeInvite,
  removeMember,
  removeWebsite,
  renameBusiness,
  setAppFolder,
  setAssetOwner,
  setCanApprove,
  setCheckBypass,
  setAssetStandards,
  setBusinessPacks,
  setContext,
  setDefaultWorker,
  setNightly,
  setPacks,
  setSourceTrusted,
  setWebsiteUrl,
  type SourceToken,
} from '../../src/businesses/index.ts'
import { github } from '../../src/github/index.ts'
import { CodeMismatch, decidePairing, PairingError, removeWorker, revokeMachine, saveWorker } from '../../src/machines/index.ts'
import { db } from '../../src/db/index.ts'
import { answerQuestion, approveAndMerge, startFix, stopFix } from '../../src/fixes/index.ts'
import { env } from '../../src/env/index.ts'
import { type DetailsChoice, detailsCookie } from './_ui/setup-state.ts'
import { checkRunWorkflow, executorKind, failRun, onMachine, RunInProgress, runScope, startCheckRun, startCheckRuns } from '../../src/execution/index.ts'

export async function signInWithGithub() {
  const { url } = await (
    await auth()
  ).api.signInSocial({ body: { provider: 'github', callbackURL: '/dashboard', errorCallbackURL: '/sign-in' }, headers: await headers() })
  redirect(url ?? '/sign-in')
}

export async function signOut() {
  await (await auth()).api.signOut({ headers: await headers() })
  redirect('/')
}

/** What a form's action reports back: why it was refused, or that it went through. */
export interface FormResult {
  error?: string
  saved?: boolean
}

/** A refusal in the engine's words, as a sentence: `a website URL is http or https` → `A website URL is http or https.` */
const refusal = (error: unknown): FormResult => {
  const text = error instanceof Error ? error.message : String(error)
  return { error: `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}` }
}

const signedIn = async () => {
  const user = await currentUser(await headers())
  if (!user) redirect('/sign-in')
  return user
}

/**
 * Step 3: the repos of one account to check, each a business of its own. One new business goes on to its setup; more
 * go to the table, filtered to the account.
 */
export async function pickReposAction(accountSlug: string, form: FormData) {
  const user = await signedIn()
  const made = await pickRepos(await db(), user.id, accountSlug, form.getAll('repo').map(Number))
  revalidatePath('/', 'layout')
  redirect(made.length === 1 ? `/b/${made[0]}` : `/dashboard?account=${encodeURIComponent(accountSlug)}`)
}

/** A business of a website alone, under the account: on to its setup. */
export async function addWebsiteBusinessAction(accountSlug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  let slug: string
  try {
    slug = await addWebsiteBusiness(await db(), user.id, accountSlug, String(form.get('url') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  redirect(`/b/${slug}`)
}

export async function renameAction(slug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await renameBusiness(await db(), user.id, slug, String(form.get('name') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** The account's packs: every business of it follows them unless it switches some. */
export async function setPacksAction(accountSlug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  const packs = form.getAll('pack').map(String)
  if (!packs.length) return { error: 'Pick at least one pack.' }
  try {
    await setPacks(await db(), user.id, accountSlug, packs)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** The packs one business follows, kept as its switches of its account's packs. */
export async function setBusinessPacksAction(slug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  const packs = form.getAll('pack').map(String)
  if (!packs.length) return { error: 'Pick at least one pack.' }
  try {
    await setBusinessPacks(await db(), user.id, slug, packs)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

/** A website of the business. */
export async function addWebsiteAction(slug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await addWebsite(await db(), user.id, slug, String(form.get('url') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

export async function setWebsiteUrlAction(slug: string, assetId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    // Moving a website with a bypass secret takes who may manage it: GitHub is asked now, with their token.
    await setWebsiteUrl(await db(), github(), user.id, slug, assetId, String(form.get('url') ?? ''), async () => githubToken(await headers()))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

export async function setAppFolderAction(slug: string, assetId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setAppFolder(await db(), user.id, slug, assetId, String(form.get('appDir') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

/** A website's firewall bypass secret, set or replaced by an owner or an admin of the business's repo; what was typed is never sent back. */
export async function setCheckBypassAction(slug: string, assetId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    // A member who is an admin of the business's repo may too: GitHub is asked now, with their token.
    await setCheckBypass(await db(), github(), user.id, slug, assetId, String(form.get('secret') ?? ''), async () => githubToken(await headers()))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

/** Removes a website's firewall bypass secret: its checks go out without one. */
export async function clearCheckBypassAction(slug: string, assetId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await clearCheckBypass(await db(), github(), user.id, slug, assetId, async () => githubToken(await headers()))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

export async function removeWebsiteAction(slug: string, assetId: string) {
  const user = await signedIn()
  await removeWebsite(await db(), user.id, slug, assetId)
  revalidatePath(`/b/${slug}`)
}

export async function setContextAction(slug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setContext(await db(), user.id, slug, String(form.get('context') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

/** Leaves setup's optional websites-and-context step, done or put off: the business's first run comes next. */
export async function leaveDetailsAction(slug: string, choice: DetailsChoice) {
  const user = await signedIn()
  if (choice !== 'done' && choice !== 'skipped') return
  const owned = await businessFor(await db(), user.id, slug)
  ;(await cookies()).set(detailsCookie(owned.id), choice, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true })
  revalidatePath(`/b/${slug}`)
  redirect(`/b/${slug}`)
}

const Wanted = z.array(z.object({ key: z.string().max(200), on: z.boolean() })).max(5000)

/** One asset's standards: the packs and items it switches on or off of the business's. */
export async function setAssetStandardsAction(slug: string, assetId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  let raw: unknown
  try {
    raw = JSON.parse(String(form.get('standards') ?? '[]'))
  } catch {
    raw = undefined
  }
  const wanted = Wanted.safeParse(raw)
  if (!wanted.success) return { error: 'Those standards could not be read; reload and try again.' }
  try {
    await setAssetStandards(await db(), user.id, slug, assetId, wanted.data)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

/** Reads a private source through the installation that grants it (the account's own, or another whose owner added it), for that repo only. */
const sourceToken: SourceToken = (installationId, repoId) =>
  github().installationToken(installationId, { repositoryIds: [repoId], permissions: { contents: 'read', metadata: 'read' } })

export async function addPackSourceAction(accountSlug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await addPackSource(await db(), github(), user.id, accountSlug, String(form.get('repo') ?? ''), sourceToken)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

export async function refreshPackSourceAction(accountSlug: string, sourceId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await refreshPackSource(await db(), github(), user.id, accountSlug, sourceId, sourceToken)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

// A refusal comes back as a result: a thrown one reaches the browser as React's minified error #441, its words lost.
export async function removePackSourceAction(accountSlug: string, sourceId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await removePackSource(await db(), user.id, accountSlug, sourceId)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

export async function setSourceTrustedAction(accountSlug: string, sourceId: string, trusted: boolean): Promise<FormResult> {
  const user = await signedIn()
  try {
    // A member who is an admin of the source's repo may too: GitHub is asked now, with their token.
    await setSourceTrusted(await db(), github(), user.id, accountSlug, sourceId, trusted, async () => githubToken(await headers()))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** Waives an item on one asset (or every asset, `assetId` null): it isn't checked until the date. */
export async function waiveAction(slug: string, assetId: string | null, item: string, waiver: { reason: string; until?: string }): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setWaiver(await db(), user.id, slug, {
      assetId,
      item,
      reason: String(waiver?.reason ?? ''),
      ...(waiver?.until ? { until: String(waiver.until) } : {}),
    })
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

export async function liftWaiverAction(slug: string, assetId: string | null, item: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await liftWaiver(await db(), user.id, slug, { assetId: typeof assetId === 'string' && assetId ? assetId : null, item })
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

/** An owner invites a GitHub user, as a member or an owner. */
export async function inviteAction(accountSlug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await inviteMember(await db(), github(), user.id, accountSlug, String(form.get('login') ?? ''), form.get('role') === 'owner' ? 'owner' : 'member')
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

export async function removeInviteAction(accountSlug: string, inviteId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await removeInvite(await db(), user.id, accountSlug, inviteId)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

export async function removeMemberAction(accountSlug: string, memberId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await removeMember(await db(), user.id, accountSlug, memberId)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** Who answers for an asset; an empty value is nobody. */
export async function setAssetOwnerAction(slug: string, assetId: string, ownerId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setAssetOwner(await db(), user.id, slug, assetId, typeof ownerId === 'string' && ownerId ? ownerId : null)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

export async function setNightlyAction(slug: string, on: boolean): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setNightly(await db(), user.id, slug, on === true)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`, 'layout')
  return { saved: true }
}

/** A worker preset on one of the person's machines; `allow` comes comma-separated. */
export async function saveWorkerAction(machineId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await saveWorker(await db(), user.id, machineId, {
      id: String(form.get('id') ?? ''),
      label: String(form.get('label') ?? ''),
      profile: String(form.get('profile') ?? ''),
      model: String(form.get('model') ?? ''),
      effort: String(form.get('effort') ?? ''),
      permissionMode: String(form.get('permissionMode') ?? ''),
      allow: String(form.get('allow') ?? '')
        .split(',')
        .map(rule => rule.trim())
        .filter(Boolean),
      maxCostUsd: String(form.get('maxCostUsd') ?? '') || undefined,
    })
  } catch (error) {
    return error instanceof ZodError ? { error: `${error.issues[0]?.message ?? 'That preset doesn’t read'}.`.replace(/\.\.$/, '.') } : refusal(error)
  }
  revalidatePath('/machines')
  return { saved: true }
}

export async function removeWorkerAction(machineId: string, workerId: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await removeWorker(await db(), user.id, machineId, workerId)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/machines')
  return { saved: true }
}

export async function revokeMachineAction(machineId: string): Promise<FormResult> {
  const user = await signedIn()
  await revokeMachine(await db(), user.id, machineId)
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** Connects (or denies) the machine waiting on this code, then shows the outcome. Connecting needs the code typed. */
export async function decidePairingAction(code: string, approve: boolean, form?: FormData) {
  const user = await signedIn()
  try {
    await decidePairing(await db(), user.id, code, approve, new Date(), String(form?.get('typed') ?? ''))
  } catch (error) {
    if (error instanceof CodeMismatch) redirect(`/machines/pair?code=${encodeURIComponent(code)}&error=mismatch`)
    if (error instanceof PairingError) redirect(`/machines/pair?code=${encodeURIComponent(code)}&error=gone`)
    throw error
  }
  redirect(`/machines/pair?done=${approve ? 'approved' : 'denied'}`)
}

/** The worker that fixes for the business when none is picked: `<machine id>:<worker id>`, or none. */
export async function setDefaultWorkerAction(accountSlug: string, value: string): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setDefaultWorker(await db(), user.id, accountSlug, typeof value === 'string' && value ? value : null)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}

/** The most items one Re-check names: each is its own engine run in the sandbox. */
const RECHECK_MAX = 5

/**
 * Press Run: records a check run of the business and starts its workflow, unless it went to the person's machine; the
 * grid polls until it ends.
 */
export async function runChecksAction(slug: string, items: unknown = [], assets: unknown = []) {
  const user = await signedIn()
  const e = env()
  const kind = executorKind(e)
  const database = await db()
  // Only items the business's assets follow, never an intrusive one (named, the engine would run its probes), once each.
  const named = Array.isArray(items) ? [...new Set(items.filter((item): item is string => typeof item === 'string'))] : []
  let checked: string[] = []
  if (named.length) {
    const owned = await businessFor(database, user.id, slug)
    const followed = new Map((await adoptionOf(database, owned.id)).grid.packs.flatMap(pack => pack.entries.map(item => [item.key, item] as const)))
    checked = named.filter(key => followed.has(key) && !(followed.get(key) as { intrusive?: boolean }).intrusive).slice(0, RECHECK_MAX)
    if (!checked.length) return
  }
  // A re-check of one cell names its asset: only one of the business's own.
  const onAssets = Array.isArray(assets) ? [...new Set(assets.filter((asset): asset is string => typeof asset === 'string'))] : []
  let onlyAssets: string[] = []
  if (onAssets.length) {
    const owned = await businessFor(database, user.id, slug)
    const slugs = new Set((await assetsOf(database, owned.id)).map(asset => asset.slug))
    onlyAssets = onAssets.filter(asset => slugs.has(asset)).slice(0, RECHECK_MAX)
    if (!onlyAssets.length) return
  }
  // A re-check of cells that are all waived would be an empty run.
  if (checked.length && onlyAssets.length) {
    const owned = await businessFor(database, user.id, slug)
    const { waivers } = (await adoptionOf(database, owned.id)).engine
    const waived = (item: string, asset: string) => waivers.some(w => w.item === item && (!w.asset || w.asset === asset))
    if (checked.every(item => onlyAssets.every(asset => waived(item, asset)))) return
  }
  try {
    const runId = await startCheckRun(database, user.id, slug, kind, checked, onlyAssets)
    // A run on the person's machine is claimed by its runner: no workflow, no sandbox.
    if (!(await onMachine(database, runId)))
      await start(checkRunWorkflow, [runId, kind]).catch(async error => {
        await failRun(database, runId, error)
        throw error
      })
  } catch (error) {
    if (!(error instanceof RunInProgress)) throw error
  }
  revalidatePath(`/b/${slug}`)
}

/**
 * Run checks over several businesses, from the table: every one the user sees (`all`), or the ones named. Each gets
 * its own run; one with a run under way is left to it.
 */
export async function runBusinessesAction(wanted: 'all' | string[]) {
  const user = await signedIn()
  const kind = executorKind(env())
  const database = await db()
  const named = wanted === 'all' ? 'all' : Array.isArray(wanted) ? wanted.filter((slug): slug is string => typeof slug === 'string') : []
  const slugs = runScope(await businessesOf(database, user.id), named)
  for (const outcome of await startCheckRuns(database, user.id, slugs, kind))
    if ('runId' in outcome && !(await onMachine(database, outcome.runId)))
      await start(checkRunWorkflow, [outcome.runId, kind]).catch(error => failRun(database, outcome.runId, error))
  revalidatePath('/dashboard')
}

/** Fix: hands the items of one asset to a preset on one of the person's machines. The pane turns to the run. */
export async function startFixAction(slug: string, assetId: string, items: string[], ref: string): Promise<FormResult & { run?: string }> {
  const user = await signedIn()
  const database = await db()
  try {
    const owned = await businessFor(database, user.id, slug)
    const run = await startFix(database, user.id, { businessId: owned.id, assetId, items, ref })
    revalidatePath(`/b/${slug}`)
    return { run }
  } catch (error) {
    return refusal(error)
  }
}

/** Allow or Deny: the answer to a tool a fix run asks to use. */
export async function answerFixAction(slug: string, runId: string, requestId: string, allow: boolean): Promise<FormResult> {
  const user = await signedIn()
  const database = await db()
  try {
    await businessFor(database, user.id, slug)
    await answerQuestion(database, user.id, runId, requestId, allow)
    return { saved: true }
  } catch (error) {
    return refusal(error)
  }
}

/** Stop: ends a fix run, at once if its machine hasn't picked it up. */
export async function stopFixAction(slug: string, runId: string): Promise<FormResult> {
  const user = await signedIn()
  const database = await db()
  try {
    await businessFor(database, user.id, slug)
    await stopFix(database, user.id, runId)
    revalidatePath(`/b/${slug}`)
    return { saved: true }
  } catch (error) {
    return refusal(error)
  }
}

/** Merge: the person's one-time approval of a fix's PR at its head commit, merged by the GitHub App. */
export async function mergeFixAction(slug: string, runId: string, method: 'merge' | 'squash' | 'rebase'): Promise<FormResult> {
  const user = await signedIn()
  const database = await db()
  try {
    const owned = await businessFor(database, user.id, slug)
    await approveAndMerge(database, github(), user.id, owned.id, runId, method)
    revalidatePath(`/b/${slug}`)
    return { saved: true }
  } catch (error) {
    return refusal(error)
  }
}

/** Settings: which items' fixes a member may approve and merge, comma-separated. */
export async function setCanApproveAction(accountSlug: string, memberId: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  try {
    await setCanApprove(await db(), user.id, accountSlug, memberId, String(form.get('patterns') ?? '').split(','))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath('/', 'layout')
  return { saved: true }
}
