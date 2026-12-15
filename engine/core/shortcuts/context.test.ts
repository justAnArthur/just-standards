import { expect, test } from 'bun:test'
import { nearestFirst } from './context.ts'

test('paths nearest a changed file first: its folder, the folders above, then the rest by distance', () => {
  const paths = [
    'README.md',
    'a/far/away/x.ts',
    'apps/web/lib/forms/submit.test.ts',
    'apps/web/lib/mail.ts',
    'apps/web/lib/ui/button.ts',
    'apps/web/package.json',
    'b/x.ts',
  ]
  expect(nearestFirst(paths, ['apps/web/lib/forms/submit.ts'])).toEqual([
    'apps/web/lib/forms/submit.test.ts',
    'apps/web/lib/mail.ts',
    'apps/web/package.json',
    'README.md',
    'apps/web/lib/ui/button.ts',
    'b/x.ts',
    'a/far/away/x.ts',
  ])
  // each changed file has its neighbours first, not only the first one
  expect(nearestFirst(paths, ['b/y.ts', 'a/far/away/y.ts']).slice(0, 2)).toEqual(['a/far/away/x.ts', 'b/x.ts'])
})
