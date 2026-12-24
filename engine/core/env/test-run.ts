// Runs `bun test` (its arguments, or ./engine ./packs) where no test can read or write the user's git config or reach the
// network: a temporary HOME and git config without a credential helper, no system git config, a proxy for every host but
// this machine, no ssh, and no Claude Code of the user's. Bun gives a program the environment it was started with, whatever a test sets
// in process.env later, so this is set before it starts; the test preload refuses a run started any other way.
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'standards-test-home-'))
const gitConfig = join(home, 'gitconfig')
// an empty helper resets the list git would ask for a password
await Bun.write(gitConfig, '[credential]\n\thelper =\n')
const nowhere = 'http://127.0.0.1:9'
const user = homedir()
const isolated = {
  ...process.env,
  STANDARDS_TEST_ISOLATED: '1',
  HOME: home,
  USERPROFILE: home,
  XDG_CONFIG_HOME: join(home, '.config'),
  GIT_CONFIG_GLOBAL: gitConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  // git over ssh ignores the proxy below; a test with a stand-in of its own names it
  GIT_SSH_COMMAND: 'false',
  HTTP_PROXY: nowhere,
  HTTPS_PROXY: nowhere,
  ALL_PROXY: nowhere,
  http_proxy: nowhere,
  https_proxy: nowhere,
  all_proxy: nowhere,
  // .invalid names never resolve (RFC 2606): a test of a name that doesn't resolve gets the lookup's error, not the proxy's
  NO_PROXY: 'localhost,127.0.0.1,::1,.invalid',
  no_proxy: 'localhost,127.0.0.1,::1,.invalid',
  // a test names its own fake; this one never starts
  STANDARDS_CLAUDE_BIN: join(home, 'no-claude'),
  COREPACK_ENABLE_NETWORK: '0',
  // what was downloaded stays usable from the user's caches
  BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR ?? join(user, '.bun', 'install', 'cache'),
  COREPACK_HOME: process.env.COREPACK_HOME ?? join(user, '.cache', 'node', 'corepack'),
  PLAYWRIGHT_BROWSERS_PATH:
    process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(user, process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'),
}
const args = process.argv.slice(2)
const tests = Bun.spawn([process.execPath, 'test', ...(args.length ? args : ['./engine', './packs'])], {
  env: isolated,
  stdio: ['inherit', 'inherit', 'inherit'],
})
const code = await tests.exited
await rm(home, { recursive: true, force: true })
process.exit(code)
