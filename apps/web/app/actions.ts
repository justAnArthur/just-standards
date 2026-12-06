'use server'
import { revalidatePath } from 'next/cache'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { start } from 'workflow/api'
import { auth, currentUser } from '../src/auth/index.ts'
import { addWebsite, pickRepos, removeWebsite, renameBusiness, setContext, setPacks, setWebsiteUrl } from '../src/businesses/index.ts'
import { db } from '../src/db/index.ts'
import { env } from '../src/env/index.ts'
import { type DetailsChoice, detailsCookie } from './_ui/setup-state.ts'
import { checkRunWorkflow, executorKind, failRun, RunInProgress, startCheckRun } from '../src/execution/index.ts'

export async function signInWithGithub() {
  const { url } = await (
    await auth()
  ).api.signInSocial({ body: { provider: 'github', callbackURL: '/dashboard', errorCallbackURL: '/' }, headers: await headers() })
  redirect(url ?? '/')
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
  if (!user) redirect('/')
  return user
}

/** Step 3: the business's name and the repos it owns, from one form per business. */
export async function pickReposAction(slug: string, form: FormData) {
  const user = await signedIn()
  const database = await db()
  const name = form.get('name')
  if (typeof name === 'string' && name.trim()) await renameBusiness(database, user.id, slug, name)
  await pickRepos(database, user.id, slug, form.getAll('repo').map(Number))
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

export async function setPacksAction(slug: string, _previous: FormResult, form: FormData): Promise<FormResult> {
  const user = await signedIn()
  const packs = form.getAll('pack').map(String)
  if (!packs.length) return { error: 'Pick at least one pack.' }
  try {
    await setPacks(await db(), user.id, slug, packs)
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
  return { saved: true }
}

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
    await setWebsiteUrl(await db(), user.id, slug, assetId, String(form.get('url') ?? ''))
  } catch (error) {
    return refusal(error)
  }
  revalidatePath(`/b/${slug}`)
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
  await signedIn()
  ;(await cookies()).set(detailsCookie(slug), choice, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true })
  revalidatePath(`/b/${slug}`)
  redirect(`/b/${slug}`)
}

/** Press Run: records a check run and starts its workflow; the grid polls until it ends. */
export async function runChecksAction(slug: string) {
  const user = await signedIn()
  const e = env()
  const kind = executorKind(e)
  const database = await db()
  try {
    const runId = await startCheckRun(database, user.id, slug, kind)
    await start(checkRunWorkflow, [runId, kind]).catch(async error => {
      await failRun(database, runId, error)
      throw error
    })
  } catch (error) {
    if (!(error instanceof RunInProgress)) throw error
  }
  revalidatePath(`/b/${slug}`)
}
