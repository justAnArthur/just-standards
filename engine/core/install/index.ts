// Installing the dependencies of a repo nobody has vouched for. Its settings (.npmrc, .yarnrc.yml, .pnpmfile.cjs) say which
// servers are asked and may run code, so the install gets neither a token nor the user's own npm settings: private packages
// come from a registry on this machine that keeps the tokens to itself (registry.ts).
export { githubPackages, isolated, type Isolated, userRegistries } from './isolated.ts'
export { installCommand, installLocked, type RunWith } from './locked.ts'
export type { PrivateRegistry } from './registry.ts'
