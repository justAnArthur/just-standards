import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { Env } from './index.ts'

const text = await Bun.file(join(import.meta.dir, '../../../.env.example')).text()
const lines = text.split('\n').filter(line => line.trim() && !line.startsWith('#'))
const example = Object.fromEntries(lines.map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))

test('.env.example, left as it is, is the defaults: none of its lines overrides one with a blank', () => {
  expect(Env.parse(example)).toEqual(Env.parse({}))
})

test('.env.example sets only variables the schema knows', () => {
  expect(Object.keys(example).filter(name => !(name in Env.shape))).toEqual([])
})
