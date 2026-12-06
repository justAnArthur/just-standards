// What every signed-in page needs first: the user (or a trip to sign in) and their businesses for the sidebar.
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser } from '../../src/auth/index.ts'
import { businessesOf } from '../../src/businesses/index.ts'
import { db } from '../../src/db/index.ts'
import type { ShellBusiness } from './shell.tsx'

export async function signedInPage() {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  const database = await db()
  const businesses = await businessesOf(database, user.id)
  const nav: ShellBusiness[] = businesses.map(business => ({ slug: business.slug, name: business.name, badge: String(business.assets) }))
  return { user, database, businesses, nav }
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
