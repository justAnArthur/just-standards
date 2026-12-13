// The app's tables. First Better Auth's, as its Drizzle adapter expects them, plus the GitHub login on the user.
import { type AnyPgColumn, bigint, bigserial, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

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

// GitHub: the App's installations and the repos each one grants, kept current by webhooks.

export const githubInstallation = pgTable('github_installation', {
  /** GitHub's installation id. */
  id: bigint('id', { mode: 'number' }).primaryKey(),
  accountId: bigint('account_id', { mode: 'number' }).notNull(),
  accountLogin: text('account_login').notNull(),
  accountType: text('account_type', { enum: ['User', 'Organization'] }).notNull(),
  suspendedAt: timestamp('suspended_at'),
  /** Set when the App is uninstalled; the account, its businesses and their history stay. */
  deletedAt: timestamp('deleted_at'),
  /** When its repos were last read from GitHub. */
  syncedAt: timestamp('synced_at'),
  createdAt: created(),
  updatedAt: updated(),
})

export const installationRepo = pgTable(
  'installation_repo',
  {
    /** GitHub's repository id: it survives renames and transfers. */
    id: bigint('id', { mode: 'number' }).primaryKey(),
    installationId: bigint('installation_id', { mode: 'number' })
      .notNull()
      .references(() => githubInstallation.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull(),
    private: boolean('private').notNull(),
    archived: boolean('archived').default(false).notNull(),
    defaultBranch: text('default_branch'),
    homepage: text('homepage'),
    /** Set when the installation stops granting it; assets keep pointing at it. */
    removedAt: timestamp('removed_at'),
    updatedAt: updated(),
  },
  table => [index('installation_repo_installation_idx').on(table.installationId)],
)

/** Webhook deliveries already applied, by GitHub's delivery id: a redelivery or replay is dropped. */
export const webhookDelivery = pgTable('webhook_delivery', {
  id: text('id').primaryKey(),
  event: text('event').notNull(),
  receivedAt: created(),
})

// Accounts: one per GitHub account or org the App is installed on, with its people, its packs and pack sources.
// Businesses: one project each (a repo and its websites, or a website alone) under an account, with its assets.

/**
 * A GitHub account or org the App is installed on, as an account here: its installation, its members and their roles,
 * the packs and pack sources its businesses follow by default. (Better Auth's `account` is a sign-in, not this.)
 */
export const githubAccount = pgTable('github_account', {
  id: text('id').primaryKey(),
  /** The URL segment, from the account login at creation. */
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  installationId: bigint('installation_id', { mode: 'number' })
    .unique()
    .references(() => githubInstallation.id, { onDelete: 'set null' }),
  createdAt: created(),
  updatedAt: updated(),
})

export const membership = pgTable(
  'membership',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => githubAccount.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'member'] }).notNull(),
    /** Where the membership comes from: the GitHub org (kept in step with it) or an owner's invite (kept until removed). */
    source: text('source', { enum: ['github', 'invite'] })
      .default('github')
      .notNull(),
    /** The member's own worker that fixes for the account's businesses when they pick none: `<machine id>:<worker id>`. */
    defaultWorker: text('default_worker'),
    /** Items (`pack/item`, `pack/*`, `*`) whose fixes this member may approve. */
    canApprove: text('can_approve').array().default([]).notNull(),
    createdAt: created(),
  },
  table => [primaryKey({ columns: [table.accountId, table.userId] })],
)

/** A business: one project, usually a repo and its websites, under an account. Its members are the account's. */
export const business = pgTable(
  'business',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => githubAccount.id, { onDelete: 'cascade' }),
    /** The URL segment, unique across accounts: the repo's name at creation, the account's login in front on a clash. */
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    /** What the business does, in its own words, added to fix prompts. */
    contextMd: text('context_md').default('').notNull(),
    /** Check its repo every night when it changed since the last run. */
    nightly: boolean('nightly').default(true).notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  table => [index('business_account_idx').on(table.accountId)],
)

export const asset = pgTable(
  'asset',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => business.id, { onDelete: 'cascade' }),
    /** The engine's asset id within its business: unique, URL-safe. */
    slug: text('slug').notNull(),
    kind: text('kind', { enum: ['repo', 'website'] }).notNull(),
    name: text('name').notNull(),
    repoId: bigint('repo_id', { mode: 'number' }).references(() => installationRepo.id, { onDelete: 'set null' }),
    /** `owner/name`, kept in step with renames. */
    repo: text('repo'),
    /** The site's production URL. */
    url: text('url'),
    stack: text('stack'),
    /**
     * A repo's app folder (`frontend/apps/www`): where its checks look in a monorepo, relative to the repo's root. The
     * whole repo when unset.
     */
    appDir: text('app_dir'),
    /** The member who answers for the asset: failing cells are theirs to see to. */
    ownerId: text('owner_id').references((): AnyPgColumn => user.id, { onDelete: 'set null' }),
    createdAt: created(),
    updatedAt: updated(),
  },
  table => [uniqueIndex('asset_business_slug_idx').on(table.businessId, table.slug), uniqueIndex('asset_business_repo_idx').on(table.businessId, table.repoId)],
)

/**
 * A website's secrets, apart from `asset` so a plain select of assets never carries them: `checkBypass` is the
 * firewall bypass secret its checks send to the site's own origin, sealed (AES-256-GCM, `businesses/secrets.ts`).
 * Written by an owner, never read back to a page: a run unseals it for that asset's own checks only.
 */
export const assetSecret = pgTable('asset_secret', {
  assetId: text('asset_id')
    .primaryKey()
    .references(() => asset.id, { onDelete: 'cascade' }),
  checkBypass: text('check_bypass').notNull(),
  /**
   * SHA-256 of the asset and the URL the secret was sealed for (`sealedFor`): a page tells whether it is set for the
   * website's URL now by comparing this, without the key and without decrypting. Null for one sealed before: not set.
   */
  urlHash: text('url_hash'),
  updatedBy: text('updated_by').references((): AnyPgColumn => user.id, { onDelete: 'set null' }),
  updatedAt: updated(),
})

// Standards and results: the packs an account adopts and each business switches, check runs, their results
// (append-only) and each cell's state.

export const adoption = pgTable(
  'adoption',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => githubAccount.id, { onDelete: 'cascade' }),
    /** A pack id: a built-in pack, or one of the account's pack sources'. Every business inherits it unless it says otherwise. */
    pack: text('pack').notNull(),
    /** The pack version followed; the latest when null. */
    version: integer('version'),
    createdAt: created(),
  },
  table => [primaryKey({ columns: [table.accountId, table.pack] })],
)

/**
 * What one business changes about its account's packs: a pack switched on or off for it. Without a row the business
 * follows the account's packs.
 */
export const businessPack = pgTable(
  'business_pack',
  {
    businessId: text('business_id')
      .notNull()
      .references(() => business.id, { onDelete: 'cascade' }),
    pack: text('pack').notNull(),
    on: boolean('on').notNull(),
    updatedAt: updated(),
  },
  table => [primaryKey({ columns: [table.businessId, table.pack] })],
)

/**
 * What one asset changes about its business's standards: a pack (`seo`) or an item (`seo/canonical`) switched on or
 * off for it. Without a row the asset inherits: the business's packs, every item of them.
 */
export const assetStandard = pgTable(
  'asset_standard',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    /** A pack id, or an item's `pack/item` key. */
    key: text('key').notNull(),
    on: boolean('on').notNull(),
    updatedAt: updated(),
  },
  table => [primaryKey({ columns: [table.assetId, table.key] })],
)

/**
 * An item's move out of a pack that still exists (its old `pack/item` key), once applied to stored adoption at deploy
 * (catalog/rename.ts): who had the item then follows the pack it moved to. Applied once; after that the owners'
 * switches win.
 */
export const appliedMove = pgTable('applied_move', {
  item: text('item').primaryKey(),
  createdAt: created(),
})

/**
 * An account's pack source: a git repo of packs, pinned to a commit. Its packs and items were read from that commit's
 * `pack.yml` and `item.yml` files as data; its check code only ever runs in a sandbox.
 */
export const packSource = pgTable(
  'pack_source',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => githubAccount.id, { onDelete: 'cascade' }),
    /** `owner/name` on GitHub. */
    repo: text('repo').notNull(),
    /**
     * GitHub's id of the repo, from the last read: who may trust it is asked by it, so a rename or a new repo under the
     * old name doesn't answer. Null for a source not read again since it was added; it is filled on the next refresh.
     */
    repoId: bigint('repo_id', { mode: 'number' }),
    /** The commit its packs were read from, and the run clones. */
    sha: text('sha').notNull(),
    /** The ref it was read at: a branch, tag or commit; the default branch when null. */
    ref: text('ref'),
    private: boolean('private').notNull(),
    /**
     * The account whose installation reads it, when that isn't this one: a private repo of another installed account
     * that the owner who added it owns too. Null: this account's installation, or none (public).
     */
    readerAccountId: text('reader_account_id').references(() => githubAccount.id, { onDelete: 'set null' }),
    /** Trusted sources' checks get the run's read-only repo token; a run with an untrusted one gets no token. */
    trusted: boolean('trusted').default(false).notNull(),
    /** The packs as read: each with its items (no recipes). */
    packs: jsonb('packs').notNull(),
    readAt: timestamp('read_at').notNull(),
    createdAt: created(),
  },
  table => [uniqueIndex('pack_source_account_repo_idx').on(table.accountId, table.repo)],
)

/**
 * A cell set aside on purpose: the item isn't checked on the asset (on every asset when `assetId` is null) until the
 * date, or for good. The engine's waiver, with who set it and why.
 */
export const waiver = pgTable(
  'waiver',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => business.id, { onDelete: 'cascade' }),
    assetId: text('asset_id').references(() => asset.id, { onDelete: 'cascade' }),
    /** `pack/item`. */
    item: text('item').notNull(),
    reason: text('reason').notNull(),
    /** The last day it holds (an ISO date); for good when null. */
    until: text('until'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: created(),
  },
  table => [index('waiver_business_idx').on(table.businessId)],
)

/**
 * An owner's invite of a GitHub user into an account: it lets them sign in, and becomes their membership the first
 * time they do. Removing it before then takes it back.
 */
export const invite = pgTable(
  'invite',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => githubAccount.id, { onDelete: 'cascade' }),
    /** The invited GitHub user's id: it survives renames, and a login someone else takes later doesn't match it. */
    githubId: bigint('github_id', { mode: 'number' }).notNull(),
    /** Their login when invited, lower-case, for showing. */
    githubLogin: text('github_login').notNull(),
    role: text('role', { enum: ['owner', 'member'] })
      .default('member')
      .notNull(),
    invitedBy: text('invited_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: created(),
    acceptedAt: timestamp('accepted_at'),
  },
  table => [uniqueIndex('invite_account_github_idx').on(table.accountId, table.githubId), index('invite_github_idx').on(table.githubId)],
)

export const checkRun = pgTable(
  'check_run',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => business.id, { onDelete: 'cascade' }),
    executor: text('executor', { enum: ['sandbox', 'fake', 'machine'] }).notNull(),
    /** What was checked: production, or a pull request's preview (`preview:<sha>`). */
    target: text('target').default('prod').notNull(),
    state: text('state', { enum: ['queued', 'running', 'done', 'failed'] }).notNull(),
    /** `pack/item`; every adopted item when empty. */
    items: text('items').array().default([]).notNull(),
    /** Asset slugs; every asset when empty (a re-check of one cell names one). */
    assets: text('assets').array().default([]).notNull(),
    startedBy: text('started_by').references(() => user.id, { onDelete: 'set null' }),
    /** Why it ran: someone pressed Run checks, re-checked a cell or an item, or the nightly check found changed repos. */
    trigger: text('trigger', { enum: ['manual', 'recheck', 'nightly'] })
      .default('manual')
      .notNull(),
    error: text('error'),
    /** The tail of what the engine printed besides results (its stderr), for the run's page. */
    log: text('log'),
    /** The machine a run with executor `machine` is bound to: only its runner claims it. */
    machineId: text('machine_id').references((): AnyPgColumn => machine.id, { onDelete: 'set null' }),
    /** When the machine's runner last reported on the run: a run whose runner went quiet is failed. */
    lastReportAt: timestamp('last_report_at'),
    /** NDJSON lines the runner has reported: a report resent after its answer was lost is not stored twice. */
    reported: integer('reported').default(0).notNull(),
    /** Why a run of someone with a machine went to Vercel Sandbox instead (its machine offline, a pack source untrusted, a nightly run). */
    sandboxReason: text('sandbox_reason'),
    /** The websites (slugs) whose bypass secret a run on a member's machine went without: only owners hold them. */
    bypassWithheld: text('bypass_withheld').array().default([]).notNull(),
    createdAt: created(),
    startedAt: timestamp('started_at'),
    finishedAt: timestamp('finished_at'),
  },
  table => [index('check_run_business_idx').on(table.businessId, table.createdAt), index('check_run_machine_idx').on(table.machineId, table.state)],
)

export const result = pgTable(
  'result',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    checkRunId: text('check_run_id')
      .notNull()
      .references(() => checkRun.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    item: text('item').notNull(),
    itemVersion: integer('item_version').notNull(),
    state: text('state', { enum: ['pass', 'fail', 'error', 'na'] }).notNull(),
    evidence: text('evidence').notNull(),
    checkedAt: timestamp('checked_at').notNull(),
    ms: integer('ms').notNull(),
  },
  table => [index('result_cell_idx').on(table.assetId, table.item, table.checkedAt)],
)

export const cell = pgTable(
  'cell',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    item: text('item').notNull(),
    state: text('state', { enum: ['pass', 'fail', 'error', 'na'] }).notNull(),
    resultId: bigint('result_id', { mode: 'number' })
      .notNull()
      .references(() => result.id, { onDelete: 'cascade' }),
    /** When it started failing; null while it passes. An error leaves it as it was. */
    failingSince: timestamp('failing_since'),
    checkedAt: timestamp('checked_at').notNull(),
  },
  table => [primaryKey({ columns: [table.assetId, table.item] })],
)

// Machines: a person's computers running just-standards-runner, paired by a device code, and their worker presets.

/** A paired machine: it authenticates with a token (only its hash is kept) and reports what it has on each heartbeat. */
export const machine = pgTable(
  'machine',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    platform: text('platform').notNull(),
    /** sha256 of the runner's token, hex. */
    tokenHash: text('token_hash').notNull(),
    version: text('version'),
    /** Its Claude Code profiles: `{ configDir, label, signedIn, account? }[]`. */
    profiles: jsonb('profiles').default([]).notNull(),
    /** Its git checkouts: `{ repo, path }[]`; the path is the machine's own. */
    checkouts: jsonb('checkouts').default([]).notNull(),
    /** What its runner says it can do besides fixes: `check` runs check runs. An older runner sends none. */
    capabilities: text('capabilities').array().default([]).notNull(),
    lastSeenAt: timestamp('last_seen_at'),
    revokedAt: timestamp('revoked_at'),
    createdAt: created(),
  },
  table => [uniqueIndex('machine_token_idx').on(table.tokenHash), index('machine_user_idx').on(table.userId)],
)

/** A device-code pairing under way: the runner polls with the device code, a signed-in person approves the user code. */
export const pairing = pgTable(
  'pairing',
  {
    id: text('id').primaryKey(),
    /** sha256 of the device code, hex: the code itself is only the runner's. */
    deviceCodeHash: text('device_code_hash').notNull(),
    /** What the person types or follows, `ABCD-2345`. */
    userCode: text('user_code').notNull(),
    name: text('name').notNull(),
    platform: text('platform').notNull(),
    /** sha256 of the address that asked, for limiting how many codes one address asks for. */
    ipHash: text('ip_hash'),
    state: text('state', { enum: ['pending', 'approved', 'denied', 'claimed'] })
      .default('pending')
      .notNull(),
    /** Who approved it. */
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    machineId: text('machine_id').references(() => machine.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at').notNull(),
    lastPolledAt: timestamp('last_polled_at'),
    createdAt: created(),
  },
  table => [uniqueIndex('pairing_device_idx').on(table.deviceCodeHash), uniqueIndex('pairing_user_code_idx').on(table.userCode)],
)

/** A worker preset on a machine: the Claude Code profile and settings a fix runs with there. */
export const worker = pgTable(
  'worker',
  {
    machineId: text('machine_id')
      .notNull()
      .references(() => machine.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    label: text('label').notNull(),
    /** A Claude Code config dir on that machine, `~/.claude`. */
    profile: text('profile').notNull(),
    model: text('model').notNull(),
    effort: text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] })
      .default('medium')
      .notNull(),
    permissionMode: text('permission_mode', { enum: ['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions'] })
      .default('acceptEdits')
      .notNull(),
    allow: text('allow').array().default([]).notNull(),
    /** A run stops once the worker and its reviews have cost this much, in USD. */
    maxCostUsd: integer('max_cost_usd').default(10).notNull(),
    updatedAt: updated(),
  },
  table => [primaryKey({ columns: [table.machineId, table.id] })],
)

// Fix runs: a member hands failing cells to a worker preset on one of their machines; its runner claims the run,
// runs `standards fix --interactive` there and sends back what Claude Code prints, asking the app what to allow.

/** A fix run of some items of one asset, on one machine with one of its presets. */
export const fixRun = pgTable(
  'fix_run',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id')
      .notNull()
      .references(() => business.id, { onDelete: 'cascade' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    /** `pack/item` */
    items: text('items').array().notNull(),
    machineId: text('machine_id').references(() => machine.id, { onDelete: 'set null' }),
    workerId: text('worker_id').notNull(),
    /** The preset as it was when the run started: model, effort, permission mode, allow rules. */
    preset: jsonb('preset').notNull(),
    startedBy: text('started_by').references(() => user.id, { onDelete: 'set null' }),
    /** `queued` until the runner claims it; then the engine's run states. */
    state: text('state', { enum: ['queued', 'running', 'done', 'failed', 'stopped'] })
      .default('queued')
      .notNull(),
    /** Someone pressed Stop: the runner ends the run at its next report. */
    stopRequested: boolean('stop_requested').default(false).notNull(),
    /** The engine's run record (`run.json`), as its last `run` line said. */
    record: jsonb('record'),
    error: text('error'),
    /** How many events it has: the next one's `seq`. */
    events: integer('events').default(0).notNull(),
    claimedAt: timestamp('claimed_at'),
    lastReportAt: timestamp('last_report_at'),
    finishedAt: timestamp('finished_at'),
    createdAt: created(),
  },
  table => [index('fix_run_business_idx').on(table.businessId, table.createdAt), index('fix_run_machine_idx').on(table.machineId, table.state)],
)

/** One line a fix run printed: Claude Code's stream-json (`claude`), the reviewer's, a verdict, a run record, the runner's own. */
export const fixEvent = pgTable(
  'fix_event',
  {
    runId: text('run_id')
      .notNull()
      .references(() => fixRun.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    kind: text('kind', { enum: ['claude', 'reviewer', 'review', 'run', 'check', 'runner', 'proposal'] }).notNull(),
    line: text('line').notNull(),
    at: timestamp('at').defaultNow().notNull(),
  },
  table => [primaryKey({ columns: [table.runId, table.seq] })],
)

/** A tool Claude Code asks to use in a run, and the answer a member gave in the app. */
export const fixQuestion = pgTable(
  'fix_question',
  {
    runId: text('run_id')
      .notNull()
      .references(() => fixRun.id, { onDelete: 'cascade' }),
    requestId: text('request_id').notNull(),
    tool: text('tool').notNull(),
    input: jsonb('input').notNull(),
    askedAt: timestamp('asked_at').defaultNow().notNull(),
    answer: text('answer', { enum: ['allow', 'deny'] }),
    message: text('message'),
    answeredBy: text('answered_by').references(() => user.id, { onDelete: 'set null' }),
    answeredAt: timestamp('answered_at'),
    /** The runner has the answer. */
    sentAt: timestamp('sent_at'),
  },
  table => [primaryKey({ columns: [table.runId, table.requestId] })],
)

/**
 * A person's approval to merge a fix run's pull request, at one head commit: used once, by the GitHub App's merge with
 * that commit as the required head. A commit pushed after it needs a new approval.
 */
export const approval = pgTable(
  'approval',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => fixRun.id, { onDelete: 'cascade' }),
    /** `owner/name` and number of the pull request. */
    repo: text('repo').notNull(),
    pr: integer('pr').notNull(),
    /** The head commit approved: the merge goes through only while the PR's head is this one. */
    headSha: text('head_sha').notNull(),
    method: text('method', { enum: ['merge', 'squash', 'rebase'] }).notNull(),
    approvedBy: text('approved_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: created(),
    /** Spent: the merge was tried. */
    usedAt: timestamp('used_at'),
    /** `merged`, or why GitHub refused. */
    result: text('result'),
    /** The merge commit. */
    mergedSha: text('merged_sha'),
  },
  // One approval per run and head: a second press on the same commit is the same approval, already spent.
  table => [uniqueIndex('approval_run_head_idx').on(table.runId, table.headSha)],
)

// The free anonymous scan of a URL (src/scans): its result kept 30 days under an unguessable link, and the limits and
// the AI budget that hold across instances.

/**
 * One anonymous scan. The link's token is never stored: `id` is its SHA-256, so the table alone opens no result. Kept
 * until `expires_at` (30 days), then deleted; nothing about who asked is kept here.
 */
export const anonymousScan = pgTable(
  'anonymous_scan',
  {
    id: text('id').primaryKey(),
    /** The URL as the guard accepted it, and the host the per-host limit counts. */
    url: text('url').notNull(),
    host: text('host').notNull(),
    state: text('state', { enum: ['queued', 'running', 'done', 'failed'] }).notNull(),
    /** Each result as it landed, for progress: the item and its state in the contract's words. */
    landed: jsonb('landed').$type<{ item: string; state: string }[]>().default([]).notNull(),
    /** The v1 result contract, as `standards scan --json` printed it and src/scans/contract.ts accepted it. */
    result: jsonb('result').$type<Record<string, unknown>>(),
    /** Why it failed, in a sentence: never the engine's raw output. */
    error: text('error'),
    /**
     * How it ended, set with `finished_at`: `done`; `failed` (the engine ended without a result, `exit_code` says how);
     * `invalid` (its result broke the contract); `timed_out` (its step's time ran out); `stopped` (its step threw); `lost`
     * (its workflow never started, or is gone). Unset on scans finished before outcomes were kept.
     */
    outcome: text('outcome', { enum: ['done', 'failed', 'invalid', 'timed_out', 'stopped', 'lost'] }),
    /** The engine's exit code, when it exited. */
    exitCode: integer('exit_code'),
    /** The AI budget day (UTC) this scan reserved from, what it reserved and spent, in millionths of a USD. */
    aiDay: text('ai_day').notNull(),
    aiReserved: bigint('ai_reserved', { mode: 'number' }).default(0).notNull(),
    aiSpent: bigint('ai_spent', { mode: 'number' }).default(0).notNull(),
    /** The reservation was given back to the day, its spend counted: once. */
    aiSettled: boolean('ai_settled').default(false).notNull(),
    createdAt: created(),
    startedAt: timestamp('started_at'),
    finishedAt: timestamp('finished_at'),
    expiresAt: timestamp('expires_at').notNull(),
  },
  table => [index('anonymous_scan_expires_idx').on(table.expiresAt), index('anonymous_scan_state_idx').on(table.state, table.createdAt)],
)

/**
 * The scan limits, a row per fixed window: scans per client (`ip`, an HMAC of the address, never the address), per
 * target domain (`host`) and in all (`all`). A scan takes one of each in one transaction, or none.
 */
export const scanLimit = pgTable(
  'scan_limit',
  {
    kind: text('kind', { enum: ['ip', 'host', 'all', 'waitlist'] }).notNull(),
    key: text('key').notNull(),
    windowStart: timestamp('window_start').notNull(),
    count: integer('count').notNull(),
  },
  table => [primaryKey({ columns: [table.kind, table.key, table.windowStart] }), index('scan_limit_window_idx').on(table.windowStart)],
)

/** The anonymous scans' AI spend per day (UTC), in millionths of a USD: spent, and reserved by scans still running. */
export const scanAiDay = pgTable('scan_ai_day', {
  day: text('day').primaryKey(),
  spent: bigint('spent', { mode: 'number' }).default(0).notNull(),
  reserved: bigint('reserved', { mode: 'number' }).default(0).notNull(),
  /** The day's budget was logged as near (80% used) and as reached (less than a scan's share left): once each a day. */
  warnedNear: boolean('warned_near').default(false).notNull(),
  warnedReached: boolean('warned_reached').default(false).notNull(),
})

/**
 * The anonymous scans of one day (UTC, by when they were asked for), as the daily cleanup counts them from
 * `anonymous_scan` before it deletes rows past their 30 days: how many ended each way, and how long they ran (from
 * the claim to the end, in ms). Counts only, nothing about a scan or who asked: kept for good, a row a day.
 */
export const scanDay = pgTable('scan_day', {
  day: text('day').primaryKey(),
  done: integer('done').default(0).notNull(),
  failed: integer('failed').default(0).notNull(),
  invalid: integer('invalid').default(0).notNull(),
  timedOut: integer('timed_out').default(0).notNull(),
  stopped: integer('stopped').default(0).notNull(),
  lost: integer('lost').default(0).notNull(),
  /** Finished scans without an outcome (ended before outcomes were kept): the row is partial while this isn't 0. */
  unrecorded: integer('unrecorded').default(0).notNull(),
  /**
   * Run time of the scans that started and whose end was seen (not `lost`: their end is when the loss was noticed):
   * median, 95th percentile and longest, in ms; null when there are none.
   */
  p50Ms: integer('p50_ms'),
  p95Ms: integer('p95_ms'),
  maxMs: integer('max_ms'),
  updatedAt: timestamp('updated_at').notNull(),
})

/**
 * One address on the waitlist for the paid watch (src/waitlist). One row per email, written once: signing up again
 * changes nothing stored. No email is sent from here.
 */
export const waitlistEntry = pgTable('waitlist_entry', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  /** Lower-cased. */
  email: text('email').notNull().unique(),
  /** The website it is about, http(s), when given. */
  url: text('url'),
  /** Whose site it is, when answered. */
  site: text('site', { enum: ['mine', 'client', 'prospect', 'built-by-someone-else'] }),
  /** A founding spot reserved (no payment is taken). */
  founding: boolean('founding').default(false).notNull(),
  /** The version of the consent wording shown next to the button when it was sent (CONSENT_VERSION). */
  consentVersion: text('consent_version').notNull(),
  /** When consent was last given with that wording. */
  consentedAt: timestamp('consented_at').notNull(),
  /** An HMAC of the client's address under SCAN_LIMIT_SECRET, as the limits count it; never the address. */
  client: text('client').notNull(),
  createdAt: created(),
})
