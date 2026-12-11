'use client'
// The suite's rail: the five products by name, each with the cell state it stands for; the one in view is marked.
import { useEffect, useState } from 'react'
import { Cell } from './cell.tsx'
import type { ShownState } from '@justanarthur/modo-ui-standards/lib/types'
import type { SampleState } from './data.ts'

export interface RailProduct {
  id: string
  name: string
  line: string
  state: SampleState | ShownState
}

export function Rail({ products, action }: { products: RailProduct[]; action: React.ReactNode }) {
  const [current, setCurrent] = useState(products[0]?.id)
  useEffect(() => {
    const sections = products.map(product => document.getElementById(product.id)).filter((el): el is HTMLElement => el !== null)
    const observer = new IntersectionObserver(
      entries => {
        const seen = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (seen) setCurrent(seen.target.id)
      },
      { rootMargin: '-35% 0px -55% 0px' },
    )
    for (const section of sections) observer.observe(section)
    return () => observer.disconnect()
  }, [products])
  return (
    <nav className="ls-rail" aria-label="The suite">
      <ol>
        {products.map(product => (
          <li key={product.id} aria-current={product.id === current ? 'true' : undefined}>
            <a href={`#${product.id}`}>
              <Cell state={product.state} />
              <span>
                <b>{product.name}</b>
                <span>{product.line}</span>
              </span>
            </a>
          </li>
        ))}
      </ol>
      {action}
    </nav>
  )
}
