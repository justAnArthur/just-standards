'use client'
// Starts the waitlist form's script (../_client/waitlist.ts) once the page is usable; the form posts without it.
import { useEffect } from 'react'

export function WaitlistScript() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    void import('../_client/waitlist.ts').then(({ startWaitlist }) => startWaitlist({ reduced }))
  }, [])
  return null
}
