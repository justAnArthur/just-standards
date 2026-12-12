import type { Context } from 'just-standards/sdk'
import { withoutComments } from 'just-standards/sdk/next'
import { perAppOrNa } from '../../apps.ts'

const GLOBAL_ERROR = /^(?:src\/)?app\/global-error\.(tsx|jsx|js|ts)$/
const LAYOUT = /^(?:src\/)?app\/(?:.*\/)?layout\.(tsx|jsx|js|ts)$/

/**
 * An App Router app has `app/global-error` that Next can render when the root layout itself throws: a Client
 * Component, default-exported, with its own `<html>` and `<body>` (it replaces the root layout). A Pages Router app is
 * n/a.
 */
export default (ctx: Context) =>
  perAppOrNa(ctx, async (app, co) => {
    const own = (path: string) => (app.root ? path.slice(app.root.length + 1) : path)
    if (!app.appFiles.some(path => LAYOUT.test(own(path)))) return { na: 'no App Router (no app/layout)' }
    const file = app.appFiles.find(path => GLOBAL_ERROR.test(own(path)))
    const dir = app.appFiles.some(path => own(path).startsWith('src/app/')) ? 'src/app/' : 'app/'
    if (!file) return { fail: `no ${dir}global-error.tsx: an error in the root layout shows Next's bare default page, with no way back` }
    const code = withoutComments((await co.read(file)) ?? '')
    const problems: string[] = []
    if (!/^\s*(['"])use client\1/.test(code)) problems.push("isn't a Client Component (no 'use client' at the top)")
    if (!/\bexport\s+default\b/.test(code)) problems.push('has no default export')
    if (!/<html\b/.test(code) || !/<body\b/.test(code)) problems.push('renders no <html> and <body> of its own (it replaces the root layout)')
    if (problems.length) return { fail: `${file} ${problems.join('; ')}` }
    return { pass: `${file} is a Client Component that renders its own <html> and <body>` }
  })
