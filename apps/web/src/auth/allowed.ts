// Invite-only: who may sign in. Until businesses carry members, a list of GitHub users.

/**
 * `ALLOWED_GITHUB_USERS`: comma-separated GitHub user ids (numbers: they survive renames) or logins
 * (case-insensitive); `*` lets anyone in.
 */
export function allows(list: string, github: { id: number | string; login: string } | undefined): boolean {
  const entries = list.split(',').map(entry => entry.trim().toLowerCase())
  if (entries.includes('*')) return true
  return !!github && (entries.includes(String(github.id)) || entries.includes(github.login.toLowerCase()))
}
