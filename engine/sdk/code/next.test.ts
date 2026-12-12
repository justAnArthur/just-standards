import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from '../testing/next.ts'
import { atLeast, checkout, functionSpan, isOutcome, nextApps, versionOf } from './next.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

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

/** The version `versionOf` reads from a package.json range (no node_modules in the checkout). */
async function versionFor(range: string) {
  const dir = await gitRepo({ 'package.json': JSON.stringify({ dependencies: { next: range } }) })
  dirs.push(dir)
  const co = await checkout(contextOf({ path: dir }))
  if (isOutcome(co)) throw new Error(co.evidence)
  const [app] = await nextApps(co)
  if (!app) throw new Error('no app')
  return versionOf(app, co)
}

test("versionOf keeps a full version range's prerelease tag (before: 15.0.0-canary.53 read as 15.0.0)", async () => {
  expect(await versionFor('15.0.0-canary.53')).toBe('15.0.0-canary.53')
  expect(await versionFor('^16.0.0-beta.0')).toBe('16.0.0-beta.0')
  // unchanged: plain and partial ranges, and none
  expect(await versionFor('^16.2.0')).toBe('16.2.0')
  expect(await versionFor('~15')).toBe('15.0.0')
  expect(await versionFor('latest')).toBeUndefined()
})

test('atLeast: releases, and an unknown version as the latest, are unchanged', () => {
  expect(atLeast('16.2.0', '16.0.0')).toBe(true)
  expect(atLeast('15.5.4', '16.0.0')).toBe(false)
  expect(atLeast('16.1.0-canary.3', '16.0.0')).toBe(true)
  expect(atLeast('15.6.0-canary.60', '16.0.0')).toBe(false)
  expect(atLeast(undefined, '16.0.0')).toBe(true)
})

test('atLeast: a prerelease of the release counts from the first prerelease of its channel that had the change', () => {
  // async request APIs: vercel/next.js#68812, first in 15.0.0-canary.171 and 15.0.0-rc.1
  const asyncApis = ['15.0.0-canary.171', '15.0.0-rc.1']
  expect(atLeast('15.0.0-canary.53', asyncApis)).toBe(false)
  expect(atLeast('15.0.0-canary.170', asyncApis)).toBe(false)
  expect(atLeast('15.0.0-canary.171', asyncApis)).toBe(true)
  expect(atLeast('15.0.0-canary.200', asyncApis)).toBe(true)
  // before: semver puts rc.0 after every canary, though it was cut months before canary.171
  expect(atLeast('15.0.0-rc.0', asyncApis)).toBe(false)
  expect(atLeast('15.0.0-rc.1', asyncApis)).toBe(true)
  expect(atLeast('15.0.0', asyncApis)).toBe(true)
  // a change already in 16.0.0-beta.0, the first 16.0.0 prerelease (its canaries came after it)
  const inBeta = ['16.0.0-beta.0', '16.0.0-canary.0']
  expect(atLeast('16.0.0-beta.0', inBeta)).toBe(true)
  expect(atLeast('16.0.0-canary.12', inBeta)).toBe(true)
  // before: a plain release left out every prerelease of it, and still does when no first prerelease is named
  expect(atLeast('16.0.0-canary.12', '16.0.0')).toBe(false)
  // a channel not named never has it: stable cacheLife arrived in 16.0.0-canary.7, never in a beta
  expect(atLeast('16.0.0-beta.0', '16.0.0-canary.7')).toBe(false)
  expect(atLeast('16.0.0-canary.6', '16.0.0-canary.7')).toBe(false)
  expect(atLeast('16.0.0-canary.7', '16.0.0-canary.7')).toBe(true)
})
