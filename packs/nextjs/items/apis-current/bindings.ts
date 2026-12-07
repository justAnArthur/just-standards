import { importsFrom } from 'just-standards/sdk/next'

const escaped = (module: string) => module.replace(/[/.]/g, '\\$&')

/**
 * Whether `text` takes `name` from `module`: imported (under any local name), re-exported from it
 * (`export { useFormState } from 'react-dom'`, the wrapper file that hides it from an import check), or read off a
 * namespace import (`import * as dom from 'react-dom'` then `dom.useFormState`).
 */
export function takes(text: string, module: string, name: string) {
  if (importsFrom(text, module).has(name) || [...importsFrom(text, module).values()].includes(name)) return true
  const from = `\\s*from\\s*['"]${escaped(module)}['"]`
  if (new RegExp(`export\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}${from}`).test(text)) return true
  const namespace = text.match(new RegExp(`import\\s*\\*\\s*as\\s+(\\w+)${from}`))?.[1]
  return namespace !== undefined && new RegExp(`\\b${namespace}\\.${name}\\b`).test(text)
}
