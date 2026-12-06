'use server'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { start } from 'workflow/api'
import { auth, currentUser } from '../src/auth/index.ts'
import { addWebsite, pickRepos, removeWebsite, renameBusiness, setPacks, setWebsiteUrl } from '../src/businesses/index.ts'
import { db } from '../src/db/index.ts'
import { env } from '../src/env/index.ts'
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

export async function pickReposAction(slug: string, form: FormData) {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  await pickRepos(await db(), user.id, slug, form.getAll('repo').map(Number))
  revalidatePath('/', 'layout')
  redirect(`/b/${slug}`)
}

export async function renameAction(slug: string, form: FormData) {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  await renameBusiness(await db(), user.id, slug, String(form.get('name') ?? ''))
  revalidatePath('/', 'layout')
}

const signedIn = async () => {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  return user
}

export async function setPacksAction(slug: string, form: FormData) {
  const user = await signedIn()
  await setPacks(await db(), user.id, slug, form.getAll('pack').map(String))
  revalidatePath(`/b/${slug}`)
}

export async function addWebsiteAction(slug: string, form: FormData) {
  const user = await signedIn()
  await addWebsite(await db(), user.id, slug, String(form.get('url') ?? ''))
  revalidatePath(`/b/${slug}`)
}

export async function setWebsiteUrlAction(slug: string, assetId: string, form: FormData) {
  const user = await signedIn()
  await setWebsiteUrl(await db(), user.id, slug, assetId, String(form.get('url') ?? ''))
  revalidatePath(`/b/${slug}`)
}

export async function removeWebsiteAction(slug: string, assetId: string) {
  const user = await signedIn()
  await removeWebsite(await db(), user.id, slug, assetId)
  revalidatePath(`/b/${slug}`)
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
