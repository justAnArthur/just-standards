# Built well: area review (Stage 2)

Area: **Built well**, "Is the code maintainable and correct?" (needs the repo). Packs: `code-quality`, `repo`, `nextjs`,
`payload`, `architecture`. Reviewed 2026-12-12 on `claude/review-built-well-528221`, cut from `feat/standard-model`.

## 1. References read (live, 2026-12-12)

| Reference | URL | What was read |
|---|---|---|
| Next.js production checklist | https://nextjs.org/docs/app/guides/production-checklist | whole page (lastUpdated 2026-11-25): 35 recommendations in Automatic optimizations; During development (Routing and rendering, Data fetching and caching, UI and accessibility, Security, Metadata and SEO, Type safety); Before going to production (Core Web Vitals, Analyzing bundles) |
| Payload production docs | https://payloadcms.com/docs/production/deployment, …/production/preventing-abuse, …/production/building-without-a-db-connection, …/database/migrations, …/upload/storage-adapters, …/authentication/overview, …/configuration/overview | every section of deployment and preventing-abuse; the production parts of the rest |
| Payload source | `packages/payload/src/index.ts:1009` (github.com/payloadcms/payload, main) | an empty `secret` throws "missing secret key" at start |
| TypeScript strictness | https://www.typescriptlang.org/tsconfig/#strict | the strict family (9 flags), noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitOverride, noFallthroughCasesInSwitch |
| ESLint / typescript-eslint / Biome | https://eslint.org/docs/latest/rules/, https://typescript-eslint.io/users/configs/, https://typescript-eslint.io/rules/no-floating-promises/, https://biomejs.dev/linter/ | recommended sets; no-floating-promises (recommended-type-checked; Biome: nursery) |
| npm / OSV | https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json, https://docs.npmjs.com/cli/v11/commands/npm-audit, https://google.github.io/osv.dev/ | the lockfile "is intended to be committed"; audit and OSV report known advisories |
| GitHub community health files | https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file | Supported file types: ACCESSIBILITY, CODE_OF_CONDUCT, CONTRIBUTING, discussion forms, FUNDING.yml, issue/PR templates, SECURITY.md, VULNERABILITY_REPORT.yml, SUPPORT.md; .github/ > root > docs/ |
| GitHub README, security policy, CODEOWNERS | …/customizing-your-repository/about-readmes, …/code-security/getting-started/adding-a-security-policy-to-your-repository, …/customizing-your-repository/about-code-owners | contents a README should cover; SECURITY.md says how to report; CODEOWNERS assigns reviewers |
| GitHub repo description and website | https://docs.github.com/en/rest/repos/repos#update-a-repository | the fields are defined (description; homepage "a URL with more information"); no GitHub page recommends their content (the `about-repositories` customizing page answers 404) |
| AGENTS.md | https://agents.md/ | suggested sections (overview, build and test commands, code style, testing, security); no required fields; "Large monorepo? Use nested AGENTS.md files"; FAQ: the closest AGENTS.md to the edited file wins |

`standards sources` flags 33 already-locked pages of these packs as changed since they were locked (Next.js docs, GitHub
docs, gitleaks, OWASP, mattpocock/skills…). I read the production checklist, agents.md and about-readmes live today and
the items still match them; the others need a person's re-read before `standards sources --update` (I did not accept
them).

## 2. Coverage matrix

Status: **covered** (by which item), **partial**, **missing** (with what to add), **elsewhere** (another area owns it),
**rejected** (with why).

### Next.js production checklist

| Section › recommendation | Status | Item / reason |
|---|---|---|
| Automatic optimizations (Server Components, code-splitting, prefetching, prerendering, caching) | rejected | on by default; nothing for a repo to meet |
| Routing › layouts | rejected | an architecture choice, no failure mode to check |
| Routing › `<Link>` for navigation | missing (proposal) | `nextjs/next-link`: internal `<a href="/…">` in app code instead of `next/link` (should); a static scan like next-image |
| Routing › error.tsx and not-found pages | partial | 404: Found's `content/not-found` (live, its recipe has the Next.js section); global error: **`nextjs/global-error` (new)**; per-segment `error.tsx`: not checked (where one is needed is a judgement) |
| Routing › "use client" boundaries, props sent to the client | rejected | judgement per component; no zero-false-positive rule |
| Routing › request-time APIs wrapped in `<Suspense>` | partial | `nextjs/cache-components` catches the build-breaking cases with cacheComponents on; without it, a whole-app dynamic opt-in shows only in `next build` output (Fast) |
| Data › fetch in Server Components; no Route Handler called from a Server Component | missing (proposal) | `nextjs/no-self-fetch`: a server file that `fetch`es its own `/api/…` route (should) |
| Data › streaming, parallel fetching, caching requests | partial | `payload/cache-on-publish` for CMS reads; generic waterfalls are judgement: rejected |
| Data › public/ for static assets | rejected | default behaviour |
| UI › Server Actions for forms | rejected | a design choice; Converts checks that forms work |
| UI › app/global-error.tsx | covered | **`nextjs/global-error` (new)** |
| UI › app/global-not-found.tsx | rejected | experimental on the page itself |
| UI › next/font | covered | `nextjs/next-font` |
| UI › next/image | covered | `nextjs/next-image` |
| UI › next/script | covered | `nextjs/next-script` |
| UI › eslint-plugin-jsx-a11y | partial | `code-quality/lint` requires Next's rules (eslint-config-next, which loads jsx-a11y) in a Next app; the a11y result itself is Usable's |
| Security › Taint API | rejected | experimental (`taint` flag); absence is no defect |
| Security › auth inside each Server Action, server-only Data Access Layer, rate limiting | missing (proposal, `cost: model` or manual) | `nextjs/server-actions-auth`: every `'use server'` export that writes reads the session first; a static scan has false positives (auth in a wrapper); proposal: an AI-judged should, or a `manual:` line |
| Security › .env.* in .gitignore | covered | `code-quality/gitignore`, `code-quality/no-env` (now cites this section) |
| Security › only public variables NEXT_PUBLIC_ | covered | `nextjs/env-vars` |
| Security › Content Security Policy | elsewhere | Safe (`security` pack, live headers) |
| Metadata › Metadata API | covered | `nextjs/metadata-api` |
| Metadata › Open Graph images, sitemap, robots | elsewhere | Found (`sharing`, `seo`), checked live |
| Type safety › TypeScript and its plugin | covered | `code-quality/typecheck` (runs tsc), `code-quality/lint-rules` (strict or noImplicitAny) |
| Before production › `next build` | partial | typecheck and lint run without a build; a build check needs the repo's env (proposal in open questions) |
| Core Web Vitals › Lighthouse, useReportWebVitals | elsewhere | Fast (`performance`) |
| Analyzing bundles › @next/bundle-analyzer, bundle tools | rejected | tools, not a standard a repo meets; bundle weight is Fast's |
| (upgrade guides) removed/deprecated APIs, async request APIs | covered | `nextjs/apis-current`, `nextjs/proxy` |
| (support policy) supported major | covered | `nextjs/framework-current` |
| (image component) remotePatterns, SVG | covered | `nextjs/image-config` |

### Payload production docs

| Page › section | Status | Item / reason |
|---|---|---|
| Deployment › The Secret Key | covered | **`payload/secret` (new, must)** |
| Deployment › test all Access Control | missing (proposal) | `payload/access-control`: every collection with a public API sets `access` (Payload's defaults require login, so only `read: () => true` on a collection with private fields fails); AI-judged or manual; not a zero-false-positive static rule |
| Deployment › Running in Production (`next start`, not dev) | rejected | the start command lives in the host's settings, not the repo, except a Dockerfile (checked by Safe/ops in the live result) |
| Deployment › Secure Cookie Settings (SSL) | elsewhere | Safe (`security/https`, live) |
| Deployment › Database (`DATABASE_URL` from env) | partial | `code-quality/tracked-secrets` fails a committed DB URL with a password; `repo/env-example` lists the variable |
| Deployment › Persistent vs Ephemeral Filesystems, cloud storage | covered | `payload/media-storage` |
| Deployment › Docker (`output: 'standalone'`, frozen install) | partial | `code-quality/lockfile` (frozen install needs a committed lockfile); standalone output only matters for Docker: rejected as a standard |
| Preventing abuse › maxLoginAttempts and lockTime | missing (proposal) | `payload/abuse-limits` (should): no auth collection sets `maxLoginAttempts: 0`; GraphQL off (`graphQL.disable`) or `maxComplexity` set; `maxDepth` not raised above 10 |
| Preventing abuse › Max Depth | missing | in `payload/abuse-limits` (above) |
| Preventing abuse › CSRF, CORS | missing (proposal) | `payload/origins` (should): `cors`/`csrf` not `'*'` when the API is used headless; needs care, Payload's default is safe |
| Preventing abuse › GraphQL complexity / disable | missing | in `payload/abuse-limits` |
| Preventing abuse › malicious uploads (verify, restrictive create, scanning) | rejected for now | access rules are judgement; scanning is an infrastructure choice |
| Authentication › Auto-Login behind an env check | missing (proposal, must) | `payload/auto-login`: `admin.autoLogin` set unconditionally (not under a NODE_ENV/env guard) logs anyone in as that user; a static scan is precise, but real not-met repos for the precision bar will be rare |
| Migrations › running in production, `push` off outside dev | covered | `payload/migrations` |
| Building without a DB connection | rejected | a deployment choice, not a defect |
| Blocks field › images | covered | `payload/block-images` |
| Live preview, redirects plugin, revalidation | covered | `payload/live-preview`, `payload/redirects`, `payload/cache-on-publish` |

### TypeScript strictness

| Option | Status | Item / reason |
|---|---|---|
| `strict` (the family of 9) | partial | `code-quality/lint-rules` accepts `strict` **or** `noImplicitAny`; strictNullChecks alone is not required. Proposal: a `code-quality/ts-strict` should that asks for `strict: true` with no family flag turned back off (version bump, tightened) |
| `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch` | rejected | opt-in, opinionated; the docs don't recommend them for every project |
| tsc passes on a fresh checkout | covered | `code-quality/typecheck` |

### ESLint / Biome recommended rules

| Rule set | Status | Item / reason |
|---|---|---|
| A linter runs, passes, with real rules | covered | `code-quality/lint` (≥10 rules at error, 9 of 10 files linted, the tool run directly) |
| eslint:recommended / Biome recommended on | partial | `lint` counts rules, not which; proposal: require the recommended preset's correctness rules (no-undef in JS, no-unused-vars, no-unreachable, no-dupe-keys…) |
| no-explicit-any, no empty catch | covered | `code-quality/lint-rules` |
| no-floating-promises (type-checked) | missing (proposal) | needs typed linting; Biome's is nursery: should, later |
| Next's rules in a Next app | covered | `code-quality/lint` |

### npm / OSV (dependencies)

| Recommendation | Status | Item |
|---|---|---|
| Commit the lockfile | covered | **`code-quality/lockfile` (new, must)**; `vulns` also fails without one |
| No known critical/high advisory | covered | `code-quality/vulns` |
| Dependencies kept current | covered | `code-quality/deps-current`, `nextjs/framework-current` |
| `engines` / `packageManager` pinned | missing (proposal) | `code-quality/toolchain-pinned` (nice): `packageManager` or `devEngines` names the manager the lockfile is from; the npm page wasn't fully readable, re-read before adding |

### GitHub community health files and repo metadata

| File / field | Status | Item / reason |
|---|---|---|
| README | covered | `repo/readme` |
| LICENSE | covered | `repo/license` |
| SECURITY.md | covered | **`repo/security-policy` (new, should, public repos)** |
| CONTRIBUTING.md, CODE_OF_CONDUCT.md, SUPPORT.md, FUNDING.yml, issue/PR templates, ACCESSIBILITY.md | rejected for the standard | community files for open-source projects with outside contributors; a business's site repo has none. They fit a `repo-standard`-style house pack |
| CODEOWNERS | rejected | a team process choice |
| Description | covered | `repo/description` (practice, GitHub docs as references) |
| Website (homepage) | covered | `repo/homepage` (practice, GitHub docs as references) |
| Topics | elsewhere | personal `repo-standard` pack |

### AGENTS.md convention

| Recommendation | Status | Item |
|---|---|---|
| Build and test commands | covered | `code-quality/agents-md` |
| Nested AGENTS.md in monorepos, the closest wins | covered | **`code-quality/agents-md` v5** |
| Project overview, code style, testing, security sections | rejected as checks | no required fields (agents.md FAQ); the recipe asks for them |

## 3. Changes on this branch

| Change | Kind | Items |
|---|---|---|
| New `code-quality/lockfile` (must, app): one committed lockfile of one manager per folder (the workspace root's for an app) pinning every registry package the package.json beside it and the app ask for | added | met, junk (empty, stale, two managers), monorepo, na fixtures |
| New `repo/security-policy` (should, repo, public only): SECURITY.md in .github/, root, docs/ or the owner's `.github` repo, with a way to report | added | met (3 paths, owner default), junk (empty, stub, template, no channel), na (private), error |
| New `nextjs/global-error` (should, app): a Client Component with its own html/body | added | met, junk, na (Pages Router); `manual:` the message and recovery |
| New `payload/secret` (must, app): the secret from the env, no literal fallback, no NEXT_PUBLIC_ | added | met (6 forms, incl. `|| ''`), junk (5 forms), na; a secret from another file is `error` (to become `manual`, row 3) |
| `code-quality/agents-md` v5: the nearest instruction file wins; above an app it must name the app; files, Makefile and scripts from the doc's folder; an app's doc held to the root lockfile | loosened, tightened | 4 new monorepo tests |
| `code-quality/tracked-secrets` v3: placeholder DB URLs, PEM headers with no key, variable names and references are no secrets (7 corpus false positives) | fixed-false-positive | 2 new tests; a random-hex test value made fixed (it fell under 3.5 bits now and then) |
| `code-quality/agents-md`: an `.env` in a bash block is no command; more dependency bins resolve | fixed-false-positive | 1 test |
| `code-quality/lockfile`: pnpm `catalog:` ranges are registry packages | (unreleased item) | 1 test |
| `repo/readme` v4: commands read from code, not prose; a Docker self-host README runs the repo; a command in several sections is no filler; a script named only in prose no longer counts | fixed-false-positive, tightened | 1 test |
| `repo/env-example` v3: mostly-one-character values are no leaked secrets (a commented-out line is still read: a value in the repo is published either way); an empty value no longer runs into the next line (the same bug gitleaks has) | fixed-false-positive | 1 test |
| `payload/migrations` v4: `push: true` is no finding (Payload's SQL adapters push only outside production); MongoDB is n/a; a workflow running a migrating package script counts; why rewritten | fixed-false-positive | 3 tests |
| `na` fixtures for `code-quality/lint` and `lint-rules` | (tests) | — |
| Practice bases with references: `duplication`, `architecture/*` (3), `repo/env-example` (a Built well practice must); `repo/description`, `repo/homepage` keep practice with GitHub docs as references | editorial | — |
| `code-quality/no-env`: cites the Next.js checklist's Security section instead of the Twelve-Factor App | editorial | — |
| `repo/fixtures/gh.ts`: a route for another repo's file (the owner's `.github`) | (tests) | — |

**`level` review.** App-level (run per app folder): agents-md, deps-current, vulns, lockfile, readme, every nextjs and
payload item, domain-glossary. Repo-level (once): lint, typecheck, lint-rules (one worktree, one install for the repo),
gitignore, no-env, tracked-secrets, secrets-history, duplication, shared-code, env-example, description, homepage,
license, security-policy, module-layout, module-seams. All as declared; no change needed. `env-example` stays repo-level:
it reads the asset's own files, so per app it would miss an example at the workspace root (see open question 5).

**Instruction files in monorepos.** `agents-md` now follows the rule `architecture/domain-glossary` already used (55ca0c5):
an app's own AGENTS.md/CLAUDE.md wins; else the nearest tracked one above it, which passes for the app only when it names
the app's folder or package name and shows the app's commands. The root holds shared rules and points to each app.

## 4. Do the secrets and vulnerability items belong in Safe? (verdict, not moved)

| Item | Verdict | Why |
|---|---|---|
| `code-quality/vulns` | **Safe** | a known critical/high advisory in a shipped dependency is a security exposure of the visitors and the owner ("Is it secure"), not maintainability; it needs the repo, which Safe items can also declare (`runs_on: source`) |
| `code-quality/tracked-secrets` | **Safe** | a credential readable in the repo is an exposure of the owner |
| `code-quality/secrets-history` | **Safe** | same, for the history; `layer: person` (rotation) fits Safe's owner-facing fixes |
| `code-quality/no-env` | **Safe**, merged into `tracked-secrets` | a tracked `.env` is one way a secret gets committed; `tracked-secrets` already reads every tracked file. Keep `no-env` as an alias of `tracked-secrets` when it moves |
| `nextjs/env-vars` (not asked, found here) | **Safe** | a secret behind NEXT_PUBLIC_ is published to every visitor |
| `nextjs/image-config` (not asked) | Safe or stays | an open image optimizer costs money and can serve SVG scripts; borderline, stays unless Safe wants it |
| `payload/secret` (new) | **Safe** | a forgeable admin session; written here because it reads the Payload config |
| `code-quality/lockfile` (new) | stays in Built well | the reproducible build is the main reason; supply-chain is secondary |
| `code-quality/gitignore` | stays | prevention and hygiene |

These moves need a Safe pack that reads the repo (e.g. `security-code`, `runs_on: source`), done in the serial step.

## 5. Precision (repo corpus)

Corpus: 29 public repos, full clones, checked 2026-12-12 (agent-proposed labels; **a person confirms each before they
count**). Next 15/16 apps, 16 Payload 3 sites, three monorepos checked at their app folder; for cache-components 5 more
repos with it on, and a grep of 21 shallow clones. Repos and SHAs: 9d8dev/pay 6000856b6b, PipedreamHQ/mcp-chat
829317e968, SSWConsulting/SSW.Rules 232512d10b, Shatlyk1011/food-delivery-app e45e7cc97e, UoaWDCC/aspa-portal-v3
a023bf20bc, UoaWDCC/ausco 27f2cba155, UoaWDCC/wdcc-website-v4 bd2b95cb3b, aliasvault/website 4840ef9af8,
aurorascharff/next16-airline b421fc6d83, aurorascharff/next16-commerce cb8a061b93, brijr/payload-starter 84714a39eb,
d1rshan/tsuki 782ad1f6d8 (apps/web), divyamdotfoo/studio-cms-platform 99d1395b60, fluid-design-io/payload-better-auth-starter
94d5165484, fredrikburmester/streamystats 40a9cae4a4 (apps/nextjs-app), get-starter/payload-nextjs-intl-shadcn-starter
3f1fa98dc2, haroldadmin/atproto-browser 96f5011703, jherr/payload-3.0-movies 8e0ce27a71, leerob/ncaam 99878b8439,
makerkit/nextjs-saas-starter-kit-lite 9ff430df9c (apps/web), miantiao-me/aigc-weekly 422096a1a6, nextjs/saas-starter
6e33e58b1e, payloadcms/website b84732fc8b, sparanoid/sts cad610d84f, tegonal/cv-manager 0a60a260f6, vercel/chatbot
a8989b522f, vercel/commerce f7521d57d2, wei/socialify c0e59333bd, x1xhlol/lucasvalbuena.com 4a92948176. The full report,
with every repo's label and note per must, is in the session notes (`built-well-precision.md`).

**Result: no must reaches the bar yet** (≥ 5 met and ≥ 5 not-met labels, zero false positives). Measured before the fixes
below (at 0fc9be8); "after" is what this branch changed, each corpus case reproduced as a fixture test, **not re-measured
on the corpus**.

| Must | Met | Not met | ? | FP (before) | FP fixed here | Bar | What's left |
|---|---|---|---|---|---|---|---|
| code-quality/agents-md v5 | 4 | 25 | 0 | 2 | 2 (env lines in a bash block; a dependency's bin) | no: 4 met | one more met label; streamystats fails for `tmux`, arguably a system tool |
| code-quality/no-env | 24 | 0 | 4 | 0 | — | no: 0 clear not-met | a person decides whether template `.env*` files (empty secrets, local demo keys) are not met; proposal in §4: merge into tracked-secrets |
| code-quality/tracked-secrets | 31 | 0 | 0 | 8 | 6 of 8 (placeholder DB URLs, PEM header without a key, variable names and `{env:X}`) | no: 0 not-met at HEAD | tegonal's dev-only `rpc_secret` in garage.toml still fails (a person decides); `CRON_SECRET=a-bunch-of-random-text-and-numbers` still fails on purpose: hyphenated words can't be told from a diceware passphrase (review of PR 79); not-met labels need repos with a real leaked key (fixtures only) |
| code-quality/secrets-history | 16 | 6 | 4 | 3 | 0 | no: 3 FP | gitleaks' default rules: a test fixture, a truncated example key, a multi-line match on an empty `KEY=` (the threshold is "any gitleaks default finding"; fix: skip test files' fake values and the empty-value run-on, as v4 did for one shape) |
| code-quality/vulns | 0 | 29 | 0 | 0 | — | no: 0 met | every lockfile in the wild has a critical/high OSV advisory today (cross-spawn@7.0.6, GHSA-ghv9-86vm-4v8m); a met label needs a freshly updated repo |
| code-quality/lockfile (new) | 28 | 1 | 0 | 0 (1 false n/a) | the false n/a (pnpm `catalog:`) | no: 1 not-met | not-met cases are rare in public repos |
| repo/readme | 19 | 4 | 1 | 4 | 4 (prose read as commands, Docker self-host READMEs, a command in three sections) | no: 4 not-met | one more not-met label |
| repo/env-example | 11 | 17 | 2 | 2 | 2 (a commented-out placeholder; an all-zero emulator key) | after the fixes, likely; re-measure | threshold question: 7 repos miss only variables with a default (`??`, `||`); the why is about crashes |
| nextjs/apis-current | 18 | 9 | 1 | 6 | 0 | no: 6 FP | the sync request-API heuristic: `.then` on the Promise, an already-awaited value typed `Awaited<…>`, `URLSearchParams` in a route handler, a helper's own `params`, opengraph-image params on 15 (sync until 16), a 15.0.0 canary that predates async params (`versionOf` normalises canaries, an SDK fix) |
| nextjs/cache-components | 13 | 0 | 0 | 0 | — | no: 0 not-met | no violation in 23 repos with cacheComponents on; not-met only from fixtures |
| nextjs/env-vars | 24 | 1 | 0 | 2 | 0 | no: 2 FP | a Datadog RUM client token (public by design) called a secret by its name; a `'1'/''` flag derived from a secret in next.config `env`. Fix: a list of browser tokens public by design (RUM client tokens, publishable keys), and read whether the inlined value is the secret or a boolean |
| payload/media-storage | 9 | 3 | 1 | 1 | 0 | no: 1 FP | a per-collection ternary value (`media: prod ? { generateFileURL } : true`) isn't read; aliasvault (self-hosted, mounted volume) is a threshold question |
| payload/migrations | 5–6 | 5 | 1 | 2 + 1 probable | 3 (MongoDB is n/a; a workflow's `pnpm db:migrate`; `push: true`, which Payload's SQL adapters ignore in production, `packages/db-postgres/src/connect.ts:129`) | after the fixes, likely; re-measure | sparanoid/sts's build command lives in Vercel's settings (a person) |
| payload/secret (new) | 12 | 1 | 1 | 0 | — | no: 1 not-met | lucasvalbuena's `?? 'dev-only…'` with a production guard is not met by the threshold, met by the why: a person decides |

**Cells that silently didn't run** (engine asks E5, E6): a `payload` range of `latest` (9d8dev/pay, food-delivery-app)
matches no stack, so none of the payload items ran; pnpm `catalog:` ranges (makerkit) match no `next` stack either.

**What this means for the release:** every Built well must ships as "not verified" until a person confirms the labels
and the corpus is extended for the musts short of not-met (or met) cases. Items with zero false positives on the corpus
(vulns, lockfile, payload/secret, cache-components, no-env) are blocked only by label counts; the rest also need the fixes
listed above.

## 6. Open questions and engine asks

**For the owner**
1. **Safe moves** (section 4): create a repo-reading Safe pack and move vulns, tracked-secrets (with no-env as alias), secrets-history, nextjs/env-vars, payload/secret?
2. **Strength of musts:** `secrets-history` and `vulns` are `must` with `strength: external`. The README calls a run of a tool `substance`; gitleaks and OSV matching run here, so I'd call secrets-history `substance` and keep vulns `external` (OSV's verdict). The architecture doc says external verdicts are never must (for Observatory/SSL Labs). Is OSV's advisory data the exception, as I propose?
3. **New musts from the proposals:** `payload/auto-login` is a clear security exposure but rare on real repos, so it can't reach 5 not-met labels; ship it as must with fixtures only, or as should until the corpus finds cases?
4. **Community health files** beyond SECURITY.md: confirm they stay out of the standard (open-source concerns).
5. **`repo/env-example`** passes a repo that reads no variable ("the code reads no environment variables"): by the "never pass because the thing is absent" rule it should be `na`. A result change (pass → na); which changelog kind? None fits exactly; I left it.
6. **The web app's catalog** (`apps/web`, `bun scripts/catalog.ts`) isn't regenerated here, to avoid conflicts with the other area branches: regenerate once in the serial step.

**Engine asks (for the engine session; written precisely, not done here)**
- E1 `engine/core/catalog/model.ts` `fixtureProblems`: `codeOf` follows a pack's shared modules, so an item whose own code never returns `na` is asked for an `na` fixture because a sibling's helper in the same module does: `code-quality/typecheck` (via `repo-run.ts` → `linters.ts`), `payload/live-preview` and `payload/redirects` (via `apps.ts`'s `perPayloadAppOrNa`, which they don't call). Fix: scan only the functions the item's script reaches, or accept an `// returns-na: no` marker in the item's check.ts.
- E2 the same function reads a `manual:` list as a path to the `manual` state and asks for a `manual` fixture (`nextjs/global-error`). Same as Lawful's E3: ask for one only when the script returns `manual`.
- E3 `manual` in `State` (row 3): `payload/secret` returns `error` "couldn't read the secret" when it comes from another file; switch to `manual` once the state exists.
- E5 stack matching: a `payload` (or any) dependency range of `latest`, or a pnpm `catalog:` range, matches no `stacks`
  entry, so the stack's items silently don't run. Read the version from the lockfile (as `framework-current` does), and
  never drop a stack item silently: an unreadable range is an `error` on the cell.
- E6 `versionOf` (`engine/sdk/code/next.ts`) normalises `15.0.0-canary.53` to 15.0.0, so a canary before a release meets
  `>=15` and `apis-current` holds it to 15's async params.
- E4 `standards sources`: 33 locked pages of these packs read as changed (likely dynamic page bytes). A content-only hash (main text, without navigation and build ids) would make "changed" mean changed.
