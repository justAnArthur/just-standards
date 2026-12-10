import { describe, expect, test } from 'bun:test'
import { locate, parseDiff, quotedIn } from './diff.ts'

const DIFF = `diff --git a/lib/mail.ts b/lib/mail.ts
index 1..2 100644
--- a/lib/mail.ts
+++ b/lib/mail.ts
@@ -10,3 +10,4 @@ export function send() {
   const site = await load()
-  const origin = env.SERVER_URL
+  const origin = env.SERVER_URL ?? \`https://\${headers().get('host')}\`
+  return deliver({ origin })
 }
diff --git a/scripts/new.ts b/scripts/new.ts
new file mode 100644
--- /dev/null
+++ b/scripts/new.ts
@@ -0,0 +1,2 @@
+const dryRun = args.includes('dry-run')
+if (!dryRun) await write()
diff --git a/old.ts b/old.ts
deleted file mode 100644
--- a/old.ts
+++ /dev/null
@@ -1 +0,0 @@
-export const gone = 1
`

describe('diff', () => {
  const files = parseDiff(DIFF)

  test('files, with new-file line numbers', () => {
    expect(files.map(f => f.path)).toEqual(['lib/mail.ts', 'scripts/new.ts', 'old.ts'])
    const mail = files[0]!
    expect(mail.lines.filter(l => l.kind === '+').map(l => l.line)).toEqual([11, 12])
    expect(mail.lines.find(l => l.kind === '-')?.line).toBe(11)
  })

  test('a quote is located by its first line, whitespace squashed, across lines', () => {
    const mail = files[0]!
    expect(locate(mail, "env.SERVER_URL ?? `https://${headers().get('host')}`")).toBe(11)
    expect(locate(files[1]!, "const dryRun = args.includes('dry-run')\n   if (!dryRun) await write()")).toBe(1)
    expect(locate(files[2]!, 'export const gone = 1')).toBe(1)
  })

  test('junk: a quote the diff does not hold, or too short to mean anything, is not located', () => {
    expect(locate(files[0]!, 'process.env.SECRET ?? ""')).toBeUndefined()
    expect(locate(files[0]!, 'origin')).toBeUndefined()
  })

  test('a quote in the description is found there', () => {
    expect(quotedIn('Already run on production (approved), 2026-12-09.', 'Already run on   production')).toBe(true)
    expect(quotedIn('Nothing here', 'Already run')).toBe(false)
  })
})
