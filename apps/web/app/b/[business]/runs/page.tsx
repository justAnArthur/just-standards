import { notFound } from 'next/navigation'
import { businessFor, NotAllowed } from '../../../../src/businesses/index.ts'
import { checkRunsOf, failStale } from '../../../../src/execution/index.ts'
import { signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import { RunsList } from '../runs-list.tsx'
import { BusinessTabs } from '../tabs.tsx'

export const dynamic = 'force-dynamic'

/** Every check run of the business, newest first (the last 100). */
export default async function RunsPage({ params }: { params: Promise<{ business: string }> }) {
  const { user, database, nav } = await signedInPage()
  const { business: slug } = await params
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[{ label: 'Businesses', href: '/dashboard' }, { label: business.name, href: `/b/${slug}` }, { label: 'Runs' }]}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
        <h1 className="m-0 text-display text-foreground">{business.name}</h1>
        <BusinessTabs slug={slug} current="runs" />
        <RunsList slug={slug} runs={await checkRunsOf(database, business.id, 100)} />
      </div>
    </Shell>
  )
}
