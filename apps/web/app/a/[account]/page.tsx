import { redirect } from 'next/navigation'

/** An account's own view is the table of its businesses: every business, filtered to it. */
export default async function AccountPage({ params }: { params: Promise<{ account: string }> }) {
  const { account } = await params
  redirect(`/dashboard?account=${encodeURIComponent(account)}`)
}
