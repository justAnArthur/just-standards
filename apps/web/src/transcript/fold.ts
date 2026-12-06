// A fix run's events, folded into what its pane shows: Claude Code's turns, the reviewer's verdicts, the run record.
// Pure, so the pane folds the lines it polls for in the browser.
import type { TranscriptItem } from '@justanarthur/modo-ui-standards'

/** One line a run printed, as the app stores it. */
export interface FixLine {
  seq: number
  kind: 'claude' | 'reviewer' | 'review' | 'run' | 'check' | 'runner' | 'proposal'
  line: string
}

/** An independent review's verdict, as the engine records it. */
export interface Review {
  attempt?: number
  /** `error`: the reviewer gave no verdict. */
  verdict: 'accept' | 'reject' | 'error'
  /** The rules it found broken, and where. */
  reasons?: { rule?: string; file?: string; line?: number; why: string }[]
  model?: string
  /** The head commit it reviewed. */
  sha?: string
  cost_usd?: number
  error?: string
}

/** What a run's lines add up to. */
export interface Folded {
  transcript: TranscriptItem[]
  reviews: Review[]
  /** What the runner itself said: the check before the fix, a missing program. */
  notes: string[]
  /** A proposal run's `proposal.md`, for a person to decide on. */
  proposal?: string
  costUsd?: number
}

type Obj = Record<string, unknown>
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A tool's output as the pane shows it: text, cut to a readable length. */
const RESULT_MAX = 4000

function resultText(content: unknown): string {
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map(block => (isObj(block) && typeof block.text === 'string' ? block.text : '')).join('\n')
        : ''
  return text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}\n…` : text
}

const parse = (line: string): Obj | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return isObj(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Folds the lines in order, onto what was folded before (`into`), so a pane polling for new lines folds only those. */
export function foldLines(lines: FixLine[], into: Folded = { transcript: [], reviews: [], notes: [] }): Folded {
  const transcript = [...into.transcript]
  const reviews = [...into.reviews]
  const notes = [...into.notes]
  let costUsd = into.costUsd
  let proposal = into.proposal
  const tools = new Map(transcript.flatMap((item, index) => (item.kind === 'tool' ? [[item.id, index] as const] : [])))
  for (const { kind, line, seq } of lines) {
    if (kind === 'proposal') {
      proposal = withoutImages(line)
      continue
    }
    if (kind === 'runner' || kind === 'check') {
      notes.push(line)
      continue
    }
    const value = parse(line)
    if (!value) continue
    if (kind === 'review' && isObj(value.review)) {
      reviews.push(value.review as unknown as Review)
      continue
    }
    if (kind !== 'claude') continue
    const message = isObj(value.message) ? value.message : undefined
    const content = message?.content
    if (value.type === 'assistant' && Array.isArray(content)) {
      content.forEach((block, n) => {
        if (!isObj(block)) return
        const id = `${seq}-${n}`
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) transcript.push({ kind: 'text', id, text: block.text })
        if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim())
          transcript.push({ kind: 'thinking', id, text: block.thinking })
        if (block.type === 'tool_use' && typeof block.id === 'string') {
          tools.set(block.id, transcript.length)
          transcript.push({ kind: 'tool', id: block.id, name: String(block.name ?? 'tool'), input: isObj(block.input) ? block.input : {} })
        }
      })
    } else if (value.type === 'user') {
      if (typeof content === 'string' && content.trim()) transcript.push({ kind: 'user', id: String(seq), text: content })
      if (!Array.isArray(content)) continue
      content.forEach((block, n) => {
        if (!isObj(block)) return
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) transcript.push({ kind: 'user', id: `${seq}-${n}`, text: block.text })
        if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
          const index = tools.get(block.tool_use_id)
          const tool = index === undefined ? undefined : transcript[index]
          if (tool?.kind === 'tool') transcript[index!] = { ...tool, result: resultText(block.content), is_error: block.is_error === true }
        }
      })
    } else if (value.type === 'result' && typeof value.total_cost_usd === 'number') {
      costUsd = value.total_cost_usd
    }
  }
  return { transcript, reviews, notes, ...(proposal === undefined ? {} : { proposal }), ...(costUsd === undefined ? {} : { costUsd }) }
}

/** A permission question in a `claude` line: Claude Code asking to use a tool (`--permission-prompt-tool stdio`). */
export function questionIn(line: string): { requestId: string; tool: string; input: Obj } | undefined {
  const value = parse(line)
  const request = isObj(value?.request) ? value.request : undefined
  if (value?.type !== 'control_request' || typeof value.request_id !== 'string' || request?.subtype !== 'can_use_tool') return undefined
  return { requestId: value.request_id, tool: String(request.tool_name ?? 'tool'), input: isObj(request.input) ? request.input : {} }
}

/** Markdown with its images left out: text from a member's machine or a PR shouldn't make viewers fetch URLs. */
export const withoutImages = (markdown: string) => markdown.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<img\b[^>]*>/gi, '')
