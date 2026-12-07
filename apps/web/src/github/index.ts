// GitHub, through the App.
import { env } from '../env/index.ts'
import { GithubApi } from './api.ts'

export { type Account, type AppCredentials, appJwt, GithubApi, GithubError, type GithubPull, type Installation, type Repo } from './api.ts'
export { parseEvent, verifySignature, type WebhookEvent } from './webhook.ts'

/** GitHub as configured for this deployment. */
export function github(): GithubApi {
  const e = env()
  return new GithubApi(
    e.GITHUB_API_URL,
    e.GITHUB_APP_ID && e.GITHUB_APP_PRIVATE_KEY ? { appId: e.GITHUB_APP_ID, privateKey: e.GITHUB_APP_PRIVATE_KEY } : undefined,
  )
}

/** Where a person installs the App on an account or org, or undefined until the App is registered. */
export function installUrl(): string | undefined {
  const e = env()
  return e.GITHUB_APP_SLUG ? `${e.GITHUB_URL}/apps/${e.GITHUB_APP_SLUG}/installations/new` : undefined
}
