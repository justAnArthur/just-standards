'use client'
// Reads the page again every few seconds while its run is under way.
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

export function RefreshWhile({ live }: { live: boolean }) {
  const router = useRouter()
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => router.refresh(), 2000)
    return () => clearInterval(timer)
  }, [live, router])
  return null
}
