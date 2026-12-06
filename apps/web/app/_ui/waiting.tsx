'use client'
// Back from GitHub before the installation reached us: read again every few seconds, then say what to do.
import Button from '@justanarthur/modo-ui/components/actions/button'
import { Spinner } from '@justanarthur/modo-ui/components/feedback/progress'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { LinkButton } from './link-button.tsx'

const EVERY_MS = 3000
const GIVE_UP_MS = 45_000

export function WaitingForGithub({ install }: { install?: string }) {
  const router = useRouter()
  const [since, setSince] = useState(() => Date.now())
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    if (timedOut) return
    const timer = setInterval(() => {
      if (Date.now() - since > GIVE_UP_MS) setTimedOut(true)
      else router.refresh()
    }, EVERY_MS)
    return () => clearInterval(timer)
  }, [router, since, timedOut])

  if (timedOut)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-body text-foreground">GitHub hasn't told us about the installation yet.</p>
        <p className="text-caption text-muted-foreground">
          It usually takes a few seconds. If the App was installed on an organization, an owner of it may still have to approve it.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="compact"
            onClick={() => {
              setSince(Date.now())
              setTimedOut(false)
              router.refresh()
            }}
          >
            Check again
          </Button>
          {install && (
            <LinkButton href={install} external variant="tertiary" size="compact">
              Open the App on GitHub
            </LinkButton>
          )}
        </div>
      </div>
    )
  return (
    <p role="status" className="flex items-center gap-2 text-body text-muted-foreground">
      <Spinner className="size-4" label="Waiting for GitHub" />
      Waiting for GitHub to confirm the installation…
    </p>
  )
}
