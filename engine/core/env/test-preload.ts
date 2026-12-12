// The test preload (bunfig.toml): this repo's tests serve their fixtures on localhost, which the private-address guard
// refuses everywhere else, so a test process lets every host through unless a test sets STANDARDS_PRIVATE_HOSTS itself.
// Only bunfig.toml loads it; nothing imports it, so no import switches the guard off.
process.env.STANDARDS_PRIVATE_HOSTS ??= '*'
