// The test preload (bunfig.toml; apps/runner's too). Tests run only through test-run.ts, which keeps them from the user's git
// config and the network: a run started otherwise ends here.
// This repo's tests serve their fixtures on localhost, which the private-address guard refuses everywhere else, so a test
// process lets every host through unless a test sets STANDARDS_PRIVATE_HOSTS itself. Only bunfig.toml loads it; nothing
// imports it, so no import switches the guard off.
if (process.env.STANDARDS_TEST_ISOLATED !== '1')
  throw new Error('run the tests with `bun run test [paths]` (apps/runner: `bun run test`), which keeps them from your git config and the network')
process.env.STANDARDS_PRIVATE_HOSTS ??= '*'
