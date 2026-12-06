// The app's tables. First Better Auth's, as its Drizzle adapter expects them, plus the GitHub login on the user.
import { bigint, boolean, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

const created = () => timestamp('created_at').defaultNow().notNull()
const updated = () =>
  timestamp('updated_at')
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull()

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: created(),
  updatedAt: updated(),
})

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: created(),
    updatedAt: updated(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  table => [index('session_user_id_idx').on(table.userId)],
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: created(),
    updatedAt: updated(),
  },
  table => [index('account_user_id_idx').on(table.userId)],
)

/**
 * GitHub identities as GitHub last reported them at sign-in, by GitHub's numeric user id (the GitHub account's
 * `account_id`). Logins can be renamed; the id can't.
 */
export const githubUser = pgTable('github_user', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  login: text('login').notNull(),
  updatedAt: updated(),
})

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  table => [index('verification_identifier_idx').on(table.identifier)],
)
