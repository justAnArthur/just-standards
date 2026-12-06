// GitHub's webhooks: the signature check, and the events that keep installations and their repos current.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Installation, Repo } from './api.ts'

/** `X-Hub-Signature-256` is `sha256=` and the HMAC of the raw body with the webhook secret. */
export function verifySignature(secret: string, body: string, signature: string | null): boolean {
  if (!signature?.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

type RepoRef = Pick<Repo, 'id' | 'full_name' | 'private'>

/** The events this app acts on, as GitHub sends them (the fields it reads). */
export type WebhookEvent =
  | {
      event: 'installation'
      action: 'created' | 'deleted' | 'suspend' | 'unsuspend' | 'new_permissions_accepted'
      installation: Installation
      repositories?: RepoRef[]
      /** Who did it: on `created`, the person who installed the App. */
      sender?: { id: number; login: string }
    }
  | {
      event: 'installation_repositories'
      action: 'added' | 'removed'
      installation: Installation
      repositories_added: RepoRef[]
      repositories_removed: RepoRef[]
    }
  | {
      event: 'repository'
      action: 'renamed' | 'archived' | 'unarchived' | 'deleted' | 'transferred' | 'edited' | 'privatized' | 'publicized'
      installation?: { id: number }
      repository: Repo
    }

const EVENTS = new Set(['installation', 'installation_repositories', 'repository'])

/** The event behind a delivery, or undefined for one this app ignores. */
export function parseEvent(name: string | null, body: string): WebhookEvent | undefined {
  if (!name || !EVENTS.has(name)) return undefined
  return { ...JSON.parse(body), event: name } as WebhookEvent
}
