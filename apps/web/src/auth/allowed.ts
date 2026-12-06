// Invite-only: who may sign in. Until businesses carry members (phase 2), a list of GitHub logins.

/** `ALLOWED_GITHUB_LOGINS`: comma-separated, case-insensitive; `*` lets anyone in. */
export function allows(list: string, login: string | null | undefined): boolean {
  const logins = list.split(',').map(entry => entry.trim().toLowerCase())
  return logins.includes('*') || (!!login && logins.includes(login.toLowerCase()))
}
