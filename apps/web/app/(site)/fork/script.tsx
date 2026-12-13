'use client'
// Starts the fork page's script (../_client/fork.ts) once the page is usable; the form works without it.
import { useEffect } from 'react'

export function ForkScript() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    void import('../_client/fork.ts').then(({ startFork }) => startFork({ reduced }))
  }, [])
  return null
}
