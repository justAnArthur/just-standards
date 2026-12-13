// A business page's business, or where its address leads now: `/b/<account>` was an account's business before each
// project became one, so it goes to the account.
import { notFound, redirect } from 'next/navigation'
import { businessFor, NotAllowed, type OwnedBusiness, oldAccountAddress } from '../../../../src/businesses/index.ts'
import type { Db } from '../../../../src/db/index.ts'

/** `section`: the page under the business (`settings`, `packs`…), so an old account address lands on its like. */
export async function loadBusiness(database: Db, userId: string, slug: string, section?: string): Promise<OwnedBusiness> {
  try {
    return await businessFor(database, userId, slug)
  } catch (error) {
    if (!(error instanceof NotAllowed)) throw error
    const account = await oldAccountAddress(database, userId, slug)
    if (account) redirect(section === 'settings' || section === 'packs' ? `/a/${account}/settings` : `/a/${account}`)
    notFound()
  }
}
