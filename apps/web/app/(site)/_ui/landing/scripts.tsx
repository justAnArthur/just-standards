'use client'
// Starts the checker page's scripts (../../_client/landing.ts) once the page is usable.
import { useEffect } from 'react'

export function LandingScripts() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    void import('../../_client/landing.ts').then(({ startLanding }) => startLanding({ reduced }))
  }, [])
  return null
}
