/**
 * The runner's variables a check's process gets, and nothing else of its environment: where programs are, the home
 * and user (where Claude Code, gh and git keep their sign-in), the temp folder, the locale, Claude Code's config
 * folder, where a browser is, and what one AI judge may cost. The run's own tokens are added to these. No API key or token of the runner's
 * (ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN): the repo's own code (an eslint config) runs in these processes and
 * could read it. Claude items use the user's own login, in Claude Code's config folder and the keychain.
 */
export const CHECK_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'CLAUDE_CONFIG_DIR',
  'PLAYWRIGHT_BROWSERS_PATH',
  // what one judge's call may cost, which this machine may set: a check and the fix after it go by the same
  'STANDARDS_AI_CALL_USD',
  'STANDARDS_CHROMIUM',
  'STANDARDS_CHROMIUM_NO_SANDBOX',
  'CHROME_DEVEL_SANDBOX',
  'NODE_EXTRA_CA_CERTS',
] as const

/** A check's environment: the allowlisted variables of `environment`, then `run`'s (the run's tokens and keys). */
export function checkEnv(environment: Record<string, string | undefined>, run: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const name of CHECK_ENV) {
    const value = environment[name]
    if (value) kept[name] = value
  }
  return { ...kept, ...run }
}
