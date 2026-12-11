'use client'
// The fix-run track, live: while it's in view, a marker walks the steps; a click on a step stops there.
import { useEffect, useRef, useState } from 'react'
import { Cell } from './cell.tsx'
import type { SampleState } from './data.ts'

export interface RunStep {
  state: SampleState | 'checking'
  label: string
  object: string
  text: string
}

export function RunTrack({ steps }: { steps: RunStep[] }) {
  const [current, setCurrent] = useState<number | null>(null)
  const [held, setHeld] = useState(false)
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    if (held || !list.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let timer: number | undefined
    const observer = new IntersectionObserver(
      ([entry]) => {
        window.clearInterval(timer)
        if (!entry?.isIntersecting) return setCurrent(null)
        setCurrent(0)
        timer = window.setInterval(() => setCurrent(at => ((at ?? -1) + 1) % steps.length), 1400)
      },
      { threshold: 0.5 },
    )
    observer.observe(list.current)
    return () => {
      observer.disconnect()
      window.clearInterval(timer)
    }
  }, [held, steps.length])

  return (
    <ol ref={list} className="ls-run-list" data-live={current === null ? undefined : 'true'}>
      {steps.map((step, index) => (
        <li key={step.label} data-state={step.state} aria-current={current === index ? 'step' : undefined}>
          <button
            type="button"
            className="ls-run-cell"
            aria-label={`${step.label}: ${step.text}`}
            aria-pressed={held && current === index}
            onClick={() => {
              setHeld(true)
              setCurrent(index)
            }}
          >
            <Cell state={step.state} className="ls-run-glyph" />
          </button>
          <h3>{step.label}</h3>
          <span className="ls-run-where">{step.object}</span>
          <p>{step.text}</p>
        </li>
      ))}
    </ol>
  )
}
