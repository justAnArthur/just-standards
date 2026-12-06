'use server'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth, currentUser } from '../src/auth/index.ts'
import { pickRepos, renameBusiness } from '../src/businesses/index.ts'
import { db } from '../src/db/index.ts'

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
