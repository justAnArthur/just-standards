'use server'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '../src/auth/index.ts'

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
