'use client'
// The hero picture: a sample page that looks finished, with a proofreader's marks on what a check finds. Each mark is
// a real standard; its margin note runs a fix (Claude Code fixing → change ready → checked again → passes), and the
// page shows the fixed version. The first mark fixes itself once the page is in view, unless motion is reduced.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Art, BrokenPicture } from './art.tsx'
import type { Block, SamplePage } from './audiences.ts'
import { Cell } from './cell.tsx'
import { CodeText } from './code-text.tsx'

type FixState = 'fail' | 'running' | 'pr-open' | 'checking' | 'pass'

const STEPS: { state: FixState; ms: number }[] = [
  { state: 'running', ms: 1300 },
  { state: 'pr-open', ms: 1200 },
  { state: 'checking', ms: 1000 },
  { state: 'pass', ms: 0 },
]
const LABEL: Record<FixState, string> = {
  fail: 'Needs fixing',
  running: 'Claude Code is fixing it',
  'pr-open': 'Change ready for review',
  checking: 'Checked again on a preview',
  pass: 'Passes',
}

export interface ShownMark {
  key: string
  title: string
  pack: string
  note: string
}

export function MarkedPage({ page, marks, caption }: { page: SamplePage; marks: ShownMark[]; caption: string }) {
  const [states, setStates] = useState<FixState[]>(() => marks.map(() => 'fail'))
  const timers = useRef<number[]>([])
  const figure = useRef<HTMLElement>(null)

  const fix = useCallback((index: number) => {
    let at = 0
    for (const step of STEPS) {
      const state = step.state
      timers.current.push(window.setTimeout(() => setStates(current => current.map((value, i) => (i === index ? state : value))), at))
      at += step.ms
    }
  }, [])

  useEffect(() => {
    const pending = timers.current
    if (!figure.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => pending.forEach(clearTimeout)
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        pending.push(window.setTimeout(() => fix(0), 900))
      },
      { threshold: 0.5 },
    )
    observer.observe(figure.current)
    return () => {
      observer.disconnect()
      pending.forEach(clearTimeout)
    }
  }, [fix])

  const passed = (mark?: number) => mark !== undefined && states[mark] === 'pass'
  const marked = (mark: number | undefined, children: ReactNode) =>
    mark === undefined ? (
      children
    ) : (
      <>
        <span className="lv-marked" data-state={states[mark]}>
          {states[mark] !== 'pass' && (
            <span className="lv-pin" aria-hidden="true">
              {mark + 1}
            </span>
          )}
          {children}
        </span>
        <span className="lv-inline-note" data-state={states[mark]} aria-hidden="true">
          {mark + 1}. {marks[mark]?.note}
        </span>
      </>
    )

  const block = (entry: Block, index: number) => {
    const show = (text: string, fixed?: string, mark?: number) => (passed(mark) && fixed ? fixed : text)
    switch (entry.kind) {
      case 'brand':
        return (
          <div key={index} className="lv-site-brand">
            <b>{entry.name}</b>
            <span>
              {entry.links.map(link => (
                <span key={link}>{link}</span>
              ))}
            </span>
          </div>
        )
      case 'banner':
        return (
          <div key={index} className="lv-site-banner">
            {marked(entry.mark, show(entry.text, entry.fixed, entry.mark))}
          </div>
        )
      case 'headline':
        return (
          <p key={index} className="lv-site-headline">
            {entry.text}
          </p>
        )
      case 'text':
        return (
          <p key={index} className="lv-site-text">
            {marked(entry.mark, show(entry.text, entry.fixed, entry.mark))}
          </p>
        )
      case 'picture':
        return (
          <div key={index} className="lv-site-picture" data-fixed={passed(entry.mark) || undefined}>
            {marked(
              entry.mark,
              <span className="lv-site-photo" role="img" aria-label={show(entry.label, entry.fixed, entry.mark)}>
                {entry.broken && !passed(entry.mark) ? <BrokenPicture /> : <Art kind={entry.art} />}
                {passed(entry.mark) && entry.fixed && (
                  <span className="lv-site-alt" aria-hidden="true">
                    {entry.fixed}
                  </span>
                )}
              </span>,
            )}
          </div>
        )
      case 'button':
        return (
          <p key={index} className="lv-site-action" data-fixed={passed(entry.mark) || undefined}>
            {marked(entry.mark, <span className="lv-site-button">{entry.text}</span>)}
          </p>
        )
      case 'form':
        return (
          <div key={index} className="lv-site-form">
            {marked(
              entry.mark,
              <span className="lv-site-form-row">
                <span className="lv-site-field">{entry.field}</span>
                <span className="lv-site-button">{entry.button}</span>
              </span>,
            )}
            {passed(entry.mark) && entry.fixed && <span className="lv-site-small">{entry.fixed}</span>}
          </div>
        )
      case 'footer':
        return (
          <p key={index} className="lv-site-footer">
            {marked(entry.mark, show(entry.text, entry.fixed, entry.mark))}
          </p>
        )
      case 'share':
        return (
          <div key={index} className="lv-site-share">
            <span className="lv-site-small">The link, shared in a chat</span>
            {marked(
              entry.mark,
              <span className="lv-share-card" data-fixed={passed(entry.mark) || undefined}>
                <span className="lv-share-image">{passed(entry.mark) ? '' : 'no image'}</span>
                <span className="lv-share-title">{show(entry.title, entry.fixed, entry.mark)}</span>
              </span>,
            )}
          </div>
        )
      case 'cookie':
        return (
          <div key={index} className="lv-site-cookie">
            {marked(
              entry.mark,
              <span className="lv-site-cookie-row">
                <span>{entry.text}</span>
                <span className="lv-site-button">Accept all</span>
                {passed(entry.mark) && <span className="lv-site-button lv-site-button-plain">Reject all</span>}
              </span>,
            )}
          </div>
        )
      case 'code':
        return (
          <div key={index} className="lv-site-code">
            <p className="lv-site-small">{entry.file}</p>
            <pre>
              {entry.lines.map((line, at) => (
                <span key={at} className="lv-code-line">
                  {marked(line.mark, <code>{show(line.text, line.fixed, line.mark) || ' '}</code>)}
                </span>
              ))}
            </pre>
          </div>
        )
    }
  }

  return (
    <figure ref={figure} className="lv-marked-page">
      <div className="lv-window">
        <div className="lv-window-bar">
          <span className="lv-window-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          {marked(page.urlMark, <span className="lv-window-url">{page.url}</span>)}
        </div>
        <div className="lv-site">{page.blocks.map(block)}</div>
      </div>
      <ol className="lv-notes" aria-label="What the checks found on this page">
        {marks.map((mark, index) => (
          <li key={mark.key} data-state={states[index]}>
            <span className="lv-pin" aria-hidden="true">
              {index + 1}
            </span>
            <span className="lv-note-hand">{mark.note}</span>
            <span className="lv-note-standard">
              <CodeText text={mark.title} />
              <span>{mark.pack}</span>
            </span>
            <span className="lv-note-state" aria-live="polite">
              <Cell state={states[index]!} size="small" />
              {LABEL[states[index]!]}
              {states[index] === 'fail' && (
                <button type="button" onClick={() => fix(index)}>
                  Fix it
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}
