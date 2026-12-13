// What every signed-in page needs first: the user (or a trip to sign in), their accounts and the businesses under
// them, for the sidebar.
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser } from '../../../src/auth/index.ts'
import { acceptInvites, accountsOf, businessesOf } from '../../../src/businesses/index.ts'
import { db } from '../../../src/db/index.ts'
import type { ShellAccount, ShellBusiness } from './shell.tsx'

export async function signedInPage() {
  const user = await currentUser(await headers())
  if (!user) redirect('/sign-in')
  const database = await db()
  // An owner's invite becomes a membership the first time its GitHub user is here.
  if (user.githubId) await acceptInvites(database, user.id, user.githubId)
  const [businesses, accounts] = await Promise.all([businessesOf(database, user.id), accountsOf(database, user.id)])
  const nav: { businesses: ShellBusiness[]; accounts: ShellAccount[] } = {
    businesses: businesses.map(business => ({ slug: business.slug, name: business.name, badge: String(business.assets) })),
    accounts: accounts.map(account => ({ slug: account.slug, name: account.name })),
  }
  return { user, database, businesses, accounts, nav }
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
