import type { Context, Outcome } from 'just-standards/sdk'
import { pagesFound } from 'just-standards/sdk/links'
import { some } from 'just-standards/sdk/site'
import { apiOf, type Operation, operationsOf } from '../../api.ts'
import { isRecord } from '../../read.ts'

const text = (value: unknown) => typeof value === 'string' && value.trim() !== ''

/** Whether an operation can be called wrongly: it takes something, or asks who calls. */
const canFail = ({ value, parameters }: Operation, secured: boolean) => {
  const security = Array.isArray(value.security) ? value.security.length > 0 : secured
  return parameters.length > 0 || value.requestBody !== undefined || security
}

const namesError = (responses: unknown) => isRecord(responses) && Object.keys(responses).some(code => /^(?:[45](?:\d\d|XX)|default)$/i.test(code))

/** What a description lacks for a program to call the API from it alone. */
export function descriptionProblems(description: Record<string, unknown>) {
  const problems: string[] = []
  const version = description.openapi ?? description.swagger
  if (!/^(?:3\.\d+(?:\.\d+)?|2\.0)/.test(String(version))) problems.push(`its version "${String(version)}" is no OpenAPI version`)
  const info = isRecord(description.info) ? description.info : {}
  if (!text(info.title) || !text(info.version)) problems.push('its info has no title or no version')
  const operations = operationsOf(description)
  if (!operations.length) {
    // webhooks alone, or paths kept in other files, are a description too
    if (!isRecord(description.webhooks) && !Object.values(isRecord(description.paths) ? description.paths : {}).some(item => isRecord(item) && item.$ref))
      problems.push('it describes no operation')
    return problems
  }
  const named = ({ method, path }: Operation) => `${method.toUpperCase()} ${path}`
  const mute = operations.filter(({ value }) => !text(value.summary) && !text(value.description))
  if (mute.length) problems.push(`${mute.length} of ${operations.length} operations don't say what they do (${some(mute.map(named), 3, ', ')})`)
  const secured = Array.isArray(description.security) && description.security.length > 0
  const silent = operations.filter(operation => canFail(operation, secured) && !namesError(operation.value.responses))
  if (silent.length) problems.push(`${silent.length} of ${operations.length} operations name no error answer (${some(silent.map(named), 3, ', ')})`)
  const ids = operations.map(({ value }) => value.operationId).filter(text) as string[]
  const twice = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))]
  if (twice.length) problems.push(`the operationId ${some(twice, 3, ', ')} is used more than once`)
  return problems
}

/**
 * A site that says it has an API describes it in OpenAPI, where a program finds it, and the description says what each
 * operation does and how it fails. A site without an API is not held to it.
 */
export default async function openapi({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no url` }
  const api = await apiOf(asset.url)
  if ('error' in api) return api.error
  if ('none' in api) return { state: 'na', evidence: api.none }
  if ('undescribed' in api) {
    const evidence = `the home page links "${api.undescribed}" (${api.docs}), but no description of the API that programs can read (OpenAPI) was found there or at /openapi.json`
    return api.sure
      ? { state: 'fail', evidence, ...pagesFound([{ page: { url: api.docs } }]) }
      : {
          state: 'manual',
          evidence: `${evidence}. A person should look: it may be a library's reference or another kind of API, or the page needs its scripts to run`,
        }
  }
  const { url, value } = api.description
  const problems = descriptionProblems(value)
  if (problems.length) return { state: 'fail', evidence: `${url}: ${problems.join('; ')}`, ...pagesFound([{ page: { url } }]) }
  return { state: 'pass', evidence: `${url} describes ${operationsOf(value).length} operations, what each does and how it fails` }
}
