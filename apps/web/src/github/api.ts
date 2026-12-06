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

  private async request<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${token}`, ...init.headers },
    })
    if (!response.ok) throw new GithubError(response.status, `GitHub ${init.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`)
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
}
