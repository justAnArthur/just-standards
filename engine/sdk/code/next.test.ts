import { expect, test } from 'bun:test'
import { functionSpan } from './next.ts'

test('functionSpan runs to the end of a curried arrow, async or generic inner ones included', () => {
  const plain = 'const refresh = (tag) => (args) => {\n  revalidateTag(tag)\n}\nconst next = 1\n'
  expect(functionSpan(plain, 0)).toEqual([1, 3])
  const asyncGeneric =
    'export const bustTags =\n  (...tags: string[]) =>\n  async <T>({ doc }: { doc: T }): Promise<T> => {\n    await revalidateTags(...tags)\n    return doc\n  }\nconst next = 1\n'
  expect(functionSpan(asyncGeneric, asyncGeneric.indexOf('const'))).toEqual([1, 6])
  const asyncExpression = 'const forward = (...tags) =>\n  async () =>\n    bust(...tags)\nconst next = 1\n'
  expect(functionSpan(asyncExpression, 0)).toEqual([1, 3])
})

test('functionSpan of a single arrow, one returning an object, and a function declaration is unchanged', () => {
  expect(functionSpan('const a = (x) => x + 1\nconst b = 2\n', 0)).toEqual([1, 1])
  expect(functionSpan('const a = (x) => ({\n  x,\n})\n', 0)).toEqual([1, 3])
  expect(functionSpan('async function a(x) {\n  return x\n}\n', 0)).toEqual([1, 3])
})
