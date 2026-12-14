// Telling a blank to fill from a secret, for checks that read config and example files.

/** Words that say a value is a blank to fill: one of them makes a value of words a placeholder. */
const MARKERS = [
  'your',
  'yours',
  'changeme',
  'change',
  'replaceme',
  'replace',
  'placeholder',
  'dummy',
  'sample',
  'example',
  'todo',
  'fixme',
  'redacted',
  'fake',
  'insert',
  'enter',
  'here',
  'tbd',
]
/**
 * Words a placeholder is written with besides its markers (`re_your_key_here`, `sk_test_xxxx`, `put-your-api-token-here`),
 * a provider's prefix among them. They don't make a value a placeholder on their own: `mypassword` is a password.
 */
const WORDS = [
  'me',
  'my',
  'with',
  'the',
  'a',
  'an',
  'goes',
  'put',
  'add',
  'set',
  'own',
  'real',
  'actual',
  'key',
  'keys',
  'api',
  'secret',
  'token',
  'password',
  'passwd',
  'pass',
  'pwd',
  'value',
  'id',
  'client',
  'access',
  'private',
  'public',
  'string',
  'app',
  'project',
  'account',
  'user',
  'name',
  'webhook',
  'signing',
  'auth',
  'live',
  'test',
  'prod',
  'dev',
  'db',
  'database',
  'service',
  'role',
  'session',
  'jwt',
  'sk',
  'pk',
  'rk',
  're',
  'whsec',
  'ghp',
  'gho',
  'ghu',
  'ghs',
  'ghr',
  'github',
  'pat',
  'xoxb',
  'xoxp',
  'xoxa',
  'xoxr',
  'xoxs',
  'npm',
  'sg',
  'ant',
  'proj',
  'stripe',
  'resend',
  'openai',
  'anthropic',
  'aws',
  'slack',
  'google',
]
/** A reference to a value kept elsewhere: `${VAR}`, `{{ var }}`, `$(cmd)`, `$VAR`, `%VAR%`, `process.env.VAR`, `{env:VAR}`, `<from the dashboard>`. */
const REFERENCE = /\$\{[^{}]*\}|\{\{[^{}]*\}\}|\$\([^()]*\)|^\$[A-Za-z_]\w*$|^%[A-Za-z_]\w*%$|\bprocess\.env\.\w+|\{env:[^{}]*\}|<[^<>]*>/g
/** Characters that fill a blank: `xxxx`, `0000`; and runs of punctuation that do: `****`, `...`, `…`, `##`. */
const FILL = /^(x+|0+)$/i
const FILL_RUN = /\*+|\.{3,}|…+|#{2,}/g
/** A run of digits counted out (`1234`, `0123456789`): a blank, not a number anyone chose. */
const counted = (token: string) => token.length >= 3 && ('01234567890'.includes(token) || '9876543210'.includes(token))
const words = (list: readonly string[]) => [...list].sort((a, b) => b.length - a.length).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

/**
 * Whether a value is a placeholder by its whole shape: empty; a reference to a value kept elsewhere (`${VAR}`,
 * `<your key>`); or made only of blank-filling words, fill characters (`xxxx`, `***`, `0000`) and punctuation, with at
 * least one word or fill that says it is a blank (`your_api_key_here`, `changeme`, `sk_test_xxxxxxxx`, `[YOUR-TOKEN]`).
 * A marker inside a random run never counts: `sk_live_` and 24 random characters that spell `your` is a secret.
 * `markers` adds words that say a value is a blank in the caller's setting (`local`, `test` in an example file).
 */
export function placeholder(value: string, markers: readonly string[] = []): boolean {
  const text = value
    .trim()
    .replace(/^(["'`])(.*)\1$/, '$2')
    .replace(REFERENCE, ' xxx ')
    .replace(FILL_RUN, ' xxx ')
  const tokens = text.split(/[^A-Za-z0-9]+/).filter(Boolean)
  // empty, or punctuation only (`-`, `.`): nothing chosen
  if (tokens.length === 0) return true
  const marker = new RegExp(`(${words([...MARKERS, ...markers]).join('|')})`, 'i')
  const vocabulary = new RegExp(`^((${words([...MARKERS, ...markers, ...WORDS]).join('|')})+\\d{0,3}|\\d{1,3})$`, 'i')
  // a word of a placeholder is short: a long run is read no further, whatever it spells
  if (!tokens.every(token => FILL.test(token) || counted(token) || (token.length <= 64 && vocabulary.test(token)))) return false
  return tokens.some(token => FILL.test(token) || counted(token) || marker.test(token))
}
