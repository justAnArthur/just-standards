'use client'
// The runner's log, live: it stops at Claude Code's question until the visitor answers. Allow lets the run go on; Deny
// sends back what the app sends ("The person running this fix denied it."), and Claude Code goes on without the tool.
import { type ReactNode, useState } from 'react'
import { Cell } from './cell.tsx'

export interface LogLine {
  mark: string
  text: ReactNode
  tone?: 'ask' | 'pass' | 'fail'
}

export function RunLog({ caption, lines, ask }: { caption: string; lines: LogLine[]; ask: ReactNode }) {
  const [answer, setAnswer] = useState<'allow' | 'deny' | null>(null)
  const at = lines.findIndex(line => line.tone === 'ask')
  const before = lines.slice(0, at)
  const after = lines.slice(at + 1)
  const row = (line: LogLine, index: number, className?: string) => (
    <li key={index} data-tone={line.tone} className={className}>
      <span className="ls-log-mark" aria-hidden="true">
        {line.tone === 'pass' ? <Cell state="pass" size="small" /> : line.mark}
      </span>
      <span>{line.text}</span>
    </li>
  )
  return (
    <figure className="ls-log">
      <figcaption>{caption}</figcaption>
      <ol aria-live="polite">
        {before.map((line, index) => row(line, index))}
        <li data-tone="ask">
          <span className="ls-log-mark" aria-hidden="true">
            ?
          </span>
          <span>
            {ask}
            <span className="ls-log-answers">
              {answer === null ? (
                <>
                  <button type="button" onClick={() => setAnswer('allow')}>
                    Allow
                  </button>
                  <button type="button" onClick={() => setAnswer('deny')}>
                    Deny
                  </button>
                </>
              ) : (
                <>
                  <span className="ls-log-answered">{answer === 'allow' ? 'Allowed' : 'Denied'}</span>
                  <button type="button" className="ls-log-again" onClick={() => setAnswer(null)}>
                    Ask again
                  </button>
                </>
              )}
            </span>
          </span>
        </li>
        {answer === 'allow' && after.map((line, index) => row(line, at + 1 + index, 'ls-log-in'))}
        {answer === 'deny' &&
          row({ mark: '…', text: 'Claude Code is told “The person running this fix denied it.” and goes on without the build' }, lines.length, 'ls-log-in')}
        {answer === null && <li className="ls-log-wait">Waiting for your answer. The run goes on when you choose.</li>}
      </ol>
    </figure>
  )
}
