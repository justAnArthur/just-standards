// GitHub's REST API as the App uses it: as the App (a JWT), as an installation (a 1-hour token), and as the user.
import { createSign } from 'node:crypto'

export interface Account {
  id: number
  login: string
  type: 'User' | 'Organization'
}

export interface Installation {
  id: number
  account: Account
  suspended_at: string | null
}

export interface Repo {
  id: number
  full_name: string
  private: boolean
  archived: boolean
  default_branch: string | null
  homepage: string | null
  /** When something was last pushed to any of its branches; null for an empty repo. */
  pushed_at?: string | null
}

export interface AppCredentials {
  appId: string
  /** The App's private key, PEM (PKCS#1 as GitHub gives it, or PKCS#8). */
  privateKey: string
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

/** A JWT that authenticates as the App for 9 minutes (GitHub allows 10), backdated a minute for clock drift. */
export function appJwt({ appId, privateKey }: AppCredentials, now = Date.now()): string {
  const seconds = Math.floor(now / 1000)
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 540, iss: appId }))}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey.replace(/\\n/g, '\n'))
  return `${unsigned}.${base64url(signature)}`
}

export class GithubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** A thin client; `baseUrl` is GitHub's API, or a stub in tests. */
export class GithubApi {
  constructor(
    readonly baseUrl: string,
    private readonly app?: AppCredentials,
  ) {}

  /** A call to GitHub; without a token, anonymous (public repos only, at a lower rate limit). */
  private async request<T>(path: string, token: string | undefined, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    })
    if (!response.ok) throw new GithubError(response.status, `GitHub ${init.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`)
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  }

  /** Every page of a list endpoint whose items sit under `key`. */
  private async all<T>(path: string, token: string, key: string): Promise<T[]> {
    const items: T[] = []
    for (let page = 1; ; page++) {
      const body = await this.request<Record<string, T[]>>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token)
      const batch = body[key] ?? []
      items.push(...batch)
      if (batch.length < 100) return items
    }
  }

  private jwt(): string {
    if (!this.app) throw new Error('the GitHub App is not configured: GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY')
    return appJwt(this.app)
  }

  /** The installations the signed-in user can reach with their user token. */
  userInstallations(userToken: string): Promise<Installation[]> {
    return this.all<Installation>('/user/installations', userToken, 'installations')
  }

  /**
   * The signed-in user's membership of an org (GitHub App user tokens need the App's `members: read`), or undefined
   * when they aren't a member.
   */
  async orgMembership(userToken: string, org: string): Promise<{ state: 'active' | 'pending'; role: 'admin' | 'member' } | undefined> {
    try {
      return await this.request(`/user/memberships/orgs/${encodeURIComponent(org)}`, userToken)
    } catch (error) {
      if (error instanceof GithubError && (error.status === 404 || error.status === 403)) return undefined
      throw error
    }
  }

  /**
   * Whether the signed-in user is an admin of the repo with GitHub id `repoId` (by their user token), and the repo still
   * belongs to `ownerLogin`: by id, a rename can't point the question at another repo, and a repo transferred out of the
   * account isn't its repo any more. Not when they can't see it.
   */
  async repoAdminById(userToken: string, repoId: number, ownerLogin: string): Promise<boolean> {
    try {
      const repo = await this.request<{ owner?: { login?: string }; permissions?: { admin?: boolean } }>(`/repositories/${repoId}`, userToken)
      return repo.permissions?.admin === true && repo.owner?.login?.toLowerCase() === ownerLogin.toLowerCase()
    } catch (error) {
      if (error instanceof GithubError && (error.status === 404 || error.status === 403)) return false
      throw error
    }
  }

  installation(id: number): Promise<Installation> {
    return this.request<Installation>(`/app/installations/${id}`, this.jwt())
  }

  /** A token acting as the installation, for an hour; `repositoryIds` and `permissions` narrow it. */
  async installationToken(id: number, narrow: { repositoryIds?: number[]; permissions?: Record<string, 'read' | 'write'> } = {}): Promise<string> {
    const body = { repository_ids: narrow.repositoryIds, permissions: narrow.permissions }
    const { token } = await this.request<{ token: string }>(`/app/installations/${id}/access_tokens`, this.jwt(), {
      method: 'POST',
      body: JSON.stringify(body),
    })
    return token
  }

  /** Every repo the installation grants. */
  async installationRepos(id: number): Promise<Repo[]> {
    return this.all<Repo>('/installation/repositories', await this.installationToken(id, { permissions: { metadata: 'read' } }), 'repositories')
  }

  /** A repo: whether it is private, its default branch. */
  repo(repo: string, token?: string): Promise<{ id: number; full_name: string; private: boolean; default_branch: string }> {
    return this.request(`/repos/${repo}`, token)
  }

  /** The commit a ref (branch, tag or sha) points at. */
  async commitSha(repo: string, ref: string, token?: string): Promise<string> {
    return (await this.request<{ sha: string }>(`/repos/${repo}/commits/${encodeURIComponent(ref)}`, token)).sha
  }

  /** Every file of a commit, with its blob's sha. */
  async files(repo: string, sha: string, token?: string): Promise<{ path: string; sha: string }[]> {
    const { tree, truncated } = await this.request<{ tree: { path: string; type: string; sha: string }[]; truncated: boolean }>(
      `/repos/${repo}/git/trees/${sha}?recursive=1`,
      token,
    )
    if (truncated) throw new Error(`${repo} has too many files to read at once`)
    return tree.filter(entry => entry.type === 'blob').map(({ path, sha }) => ({ path, sha }))
  }

  /** A file's text, by its blob's sha. */
  async blob(repo: string, sha: string, token?: string): Promise<string> {
    const { content, encoding } = await this.request<{ content: string; encoding: string }>(`/repos/${repo}/git/blobs/${sha}`, token)
    return encoding === 'base64' ? Buffer.from(content, 'base64').toString('utf8') : content
  }

  /** A GitHub user by login, anonymously: their numeric id survives renames. Undefined when there is none. */
  async user(login: string): Promise<{ id: number; login: string } | undefined> {
    try {
      return await this.request<{ id: number; login: string }>(`/users/${encodeURIComponent(login)}`, undefined)
    } catch (error) {
      if (error instanceof GithubError && error.status === 404) return undefined
      throw error
    }
  }

  /** A pull request: its state, head commit and how mergeable GitHub finds it. */
  pull(repo: string, number: number, token: string): Promise<GithubPull> {
    return this.request(`/repos/${repo}/pulls/${number}`, token)
  }

  /** The files a pull request changes (the first 100). */
  pullFiles(repo: string, number: number, token: string): Promise<{ filename: string; additions: number; deletions: number }[]> {
    return this.request(`/repos/${repo}/pulls/${number}/files?per_page=100`, token)
  }

  /** The check runs on a commit; none when the App may not read checks. */
  async checkRuns(repo: string, sha: string, token: string): Promise<{ name: string; status: string; conclusion: string | null }[]> {
    try {
      return (
        await this.request<{ check_runs: { name: string; status: string; conclusion: string | null }[] }>(
          `/repos/${repo}/commits/${sha}/check-runs?per_page=100`,
          token,
        )
      ).check_runs
    } catch (error) {
      if (error instanceof GithubError && (error.status === 403 || error.status === 404)) return []
      throw error
    }
  }

  /**
   * Merges a pull request, only while its head is still `sha`: GitHub refuses (409) once a commit was pushed after it.
   * Needs the App's `contents: write` and `pull_requests: write`.
   */
  mergePull(
    repo: string,
    number: number,
    sha: string,
    method: 'merge' | 'squash' | 'rebase',
    token: string,
  ): Promise<{ merged: boolean; sha: string; message: string }> {
    return this.request(`/repos/${repo}/pulls/${number}/merge`, token, { method: 'PUT', body: JSON.stringify({ sha, merge_method: method }) })
  }

  /** Deletes a branch (a merged fix's), as `git push --delete` would. */
  async deleteBranch(repo: string, branch: string, token: string): Promise<void> {
    await this.request(`/repos/${repo}/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`, token, { method: 'DELETE' })
  }
}

/** A pull request as GitHub's REST API returns it: the fields the app reads. */
export interface GithubPull {
  number: number
  html_url: string
  title: string
  body: string | null
  state: 'open' | 'closed'
  draft: boolean
  merged: boolean
  /** null while GitHub is still working it out. */
  mergeable: boolean | null
  /** `clean`, `blocked`, `behind`, `dirty`, `unstable`, `draft`, `has_hooks`, `unknown`. */
  mergeable_state: string
  head: { sha: string; ref: string; repo: { full_name: string } | null }
  base: { ref: string }
  additions: number
  deletions: number
  changed_files: number
  created_at: string
}
