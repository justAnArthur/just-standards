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

**The decisions round** (branch `review/built-well-decisions`, the owner's bar and the verifier's labels). Each fix has a
test that fails before it and passes after.

| Change | Kind | Items |
|---|---|---|
| `code-quality/agents-md` v6: tmux and screen are system tools; a bare `bun run` in prose names the command (streamystats) | fixed-false-positive | 1 test (met + junk) |
| `nextjs/apis-current` v3: a function's own `params`/`searchParams` parameter is no prop (airline, next16-commerce, wdcc, streamystats); a route handler has no searchParams prop; image routes' params are Promises only from 16 (commerce); a 15.0.0 prerelease predates async APIs (jherr) | fixed-false-positive | 3 tests |
| `nextjs/apis-current` v3: `priority` on next/image under an alias (fluid); single-argument `revalidateTag` (the v16 guide, Caching APIs) | tightened | 2 tests |
| SDK `versionOf` keeps a range's prerelease tag (E6); `atLeast` takes the first prerelease of each channel that had a change, as release channels aren't ordered by time (15.0.0-rc.0 predates 15.0.0-canary.171). apis-current's rules name theirs in `arrived.ts`, read in vercel/next.js at the tags: async APIs #68812 from 15.0.0-canary.171 and rc.1; the 16 removals and deprecations from 16.0.0-beta.0; stable cacheLife from canary.7; dynamicIO's removal from canary.5; the rest from the release (a prerelease skips them: a possible false negative, never a false positive) | fix(sdk), fixed-false-positive | SDK tests (before and after), 4 pack tests |
| `repo/env-example`: variables read only by a computed name (`process.env[key]`) are an error, not n/a (haroldadmin reads them through `env(name)`); beside named reads the example lists, they make it manual, each computed read named (file:line) | (v4, unreleased) | 1 test (error, manual, junk) |
| `repo/env-example` v4: optional and defaulted variables are listed too; the evidence names missing variables and a secret-looking value together (jherr); no variables read is n/a | tightened | 2 tests |
| Severity must → should, each "back to must when it has the labels": lockfile, readme, cache-components, media-storage, vulns, tracked-secrets, secrets-history, env-vars, secret | severity | — |
| `security-source/secrets-history` strength external → substance | editorial | — |

**`level` review.** App-level (run per app folder): agents-md, deps-current, vulns, lockfile, readme, every nextjs and
payload item, domain-glossary. Repo-level (once): lint, typecheck, lint-rules (one worktree, one install for the repo),
gitignore, no-env, tracked-secrets, secrets-history, duplication, shared-code, env-example, description, homepage,
license, security-policy, module-layout, module-seams. All as declared; no change needed. `env-example` stays repo-level:
it reads the asset's own files, so per app it would miss an example at the workspace root (see open question 5).

**Instruction files in monorepos.** `agents-md` now follows the rule `architecture/domain-glossary` already used (55ca0c5):
an app's own AGENTS.md/CLAUDE.md wins; else the nearest tracked one above it, which passes for the app only when it names
the app's folder or package name and shows the app's commands. The root holds shared rules and points to each app.

## 4. Do the secrets and vulnerability items belong in Safe? (verdict; moved in PR 80)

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

**Method.** 29 public repos at fixed SHAs (list below). An agent proposed each label from the repo's files; an
independent verifier re-checked every label at the same SHAs, without running any repo's code, and changed six
(scratchpad report `labels/built-well.md`, 2026-12-12). Only its verdicts count here: **M** confirmed met, **N**
confirmed not met, **P** needs a person (never counted). The four musts that have the label counts were then
**re-measured**: their current checks were run on every repo at its SHA (shallow clones, deleted afterwards), and each
state was compared with the confirmed labels. A label was never changed to reach a count.

Repos and SHAs: 9d8dev/pay 6000856b6b, PipedreamHQ/mcp-chat 829317e968, SSWConsulting/SSW.Rules 232512d10b,
Shatlyk1011/food-delivery-app e45e7cc97e, UoaWDCC/aspa-portal-v3 a023bf20bc, UoaWDCC/ausco 27f2cba155,
UoaWDCC/wdcc-website-v4 bd2b95cb3b, aliasvault/website 4840ef9af8, aurorascharff/next16-airline b421fc6d83,
aurorascharff/next16-commerce cb8a061b93, brijr/payload-starter 84714a39eb, d1rshan/tsuki 782ad1f6d8 (apps/web),
divyamdotfoo/studio-cms-platform 99d1395b60, fluid-design-io/payload-better-auth-starter 94d5165484,
fredrikburmester/streamystats 40a9cae4a4 (apps/nextjs-app), get-starter/payload-nextjs-intl-shadcn-starter 3f1fa98dc2,
haroldadmin/atproto-browser 96f5011703, jherr/payload-3.0-movies 8e0ce27a71, leerob/ncaam 99878b8439,
makerkit/nextjs-saas-starter-kit-lite 9ff430df9c (apps/web), miantiao-me/aigc-weekly 422096a1a6, nextjs/saas-starter
6e33e58b1e, payloadcms/website b84732fc8b, sparanoid/sts cad610d84f, tegonal/cv-manager 0a60a260f6, vercel/chatbot
a8989b522f, vercel/commerce f7521d57d2, wei/socialify c0e59333bd, x1xhlol/lucasvalbuena.com 4a92948176; for
cache-components also rohittcodes/luno, kirkwat/portfolio-blog, 47vigen/cheghadr, claireso/journal, goncy/salancy.

**The bar** (owner, 2026-12-12): a must ships as must in v1 only with zero false positives on ≥ 5 confirmed met and
≥ 5 confirmed not-met labels; otherwise as should, with a `severity` changelog entry ("back to must when it has the
labels").

| Must (version) | M | N | P | Re-measured on the corpus | Bar | v1 severity |
|---|---|---|---|---|---|---|
| code-quality/agents-md (v6) | 5 | 24 | 0 | 29/29 match; 0 FP, 0 FN | met | **must** |
| repo/env-example (v4) | 8 | 17 | 2 | 25/25 labelled match; 0 FP, 0 FN | met | **must** |
| nextjs/apis-current (v3) | 17 | 11 | 0 | 28/28 match; 0 FP, 0 FN | met | **must** |
| payload/migrations (v4) | 6 | 5 | 1 | 11/11 match (9d8dev, not met, also fails); 0 FP | met | **must** |
| code-quality/lockfile (v2) | 28 | 1 | 0 | not re-run (recorded: 0 FP after the `catalog:` fix) | 1 not-met | should |
| repo/readme (v5) | 19 | 4 | 1 | not re-run (4 recorded FPs fixed by tests) | 4 not-met | should |
| nextjs/cache-components (v5) | 13 | 0 | 0 | recorded 0 FP | 0 not-met | should |
| payload/media-storage (v4) | 9 | 3 | 1 | recorded 1 FP (a ternary), not fixed | 3 not-met, 1 FP | should |
| security-source/tracked-secrets (v5) | 25 | 4 | 0 | not re-run | 4 not-met | should |
| security-source/secrets-history (v5) | 20 | 4 | 5 | recorded 3 FP (gitleaks default rules) | 4 not-met, FP | should |
| security-source/vulns (v3) | 0 | 29 | 0 | recorded 0 FP | 0 met | should |
| security-source/env-vars (v3) | 26 | 1 | 0 | recorded 2 FP, not fixed | 1 not-met, FP | should |
| security-source/secret (v2) | 14 | 1 | 1 | recorded 0 FP | 1 not-met | should |

"M" for media-storage and secret counts 9d8dev and food-delivery-app, whose `payload: latest` keeps the engine from
running payload items (E5); their labels are confirmed, but the check's result there is from a direct run.

**Per-repo labels (verifier's verdicts)**

- **agents-md.** M: brijr, socialify, aigc-weekly, lucasvalbuena, streamystats (verifier changed N→M: the root
  CLAUDE.md names apps/nextjs-app and shows every command; `tmux` is a system tool). N: SSW.Rules (no `test` shown),
  next16-airline, next16-commerce, tsuki, makerkit (no command), and the 19 repos without any AGENTS.md/CLAUDE.md
  (9d8dev, aliasvault, divyam, fluid, get-starter, haroldadmin, jherr, ncaam, saas-starter, payloadcms, mcp-chat, food,
  sts, tegonal, aspa, ausco, wdcc, chatbot, commerce).
- **env-example.** M: 9d8dev, brijr, get-starter, saas-starter, ausco, commerce, food, tegonal. no longer M (were
  vacuous M): ncaam is n/a (reads no variable); haroldadmin is an error, as it reads them only through `env(name)`,
  which can't be listed (a person labels it). N: jherr (verifier changed M→N: optional `BLOB_READ_WRITE_TOKEN` unlisted, the same
  rule as the 7 "optional" repos), streamystats, payloadcms, SSW.Rules, sts, aigc-weekly, divyam, aspa, lucasvalbuena,
  aliasvault, next16-airline, next16-commerce, wdcc, chatbot, mcp-chat, socialify, fluid. P: tsuki (verifier changed
  N→P: `DATABASE_URL` is in `.secrets/neon.env.example`), makerkit (a committed apps/web/.env lists the public
  variables, not CAPTCHA_SECRET_TOKEN).
- **apis-current.** M: next16-airline, next16-commerce, streamystats, wdcc, commerce, jherr, 9d8dev, haroldadmin,
  saas-starter, sts, SSW.Rules, tegonal, ausco, chatbot, aigc-weekly, food, aspa. N: fluid (verifier changed M→N:
  `priority` on next/image through an alias), socialify (runtime `'edge'`), aliasvault and mcp-chat (`next lint`,
  `priority`), payloadcms (sync searchParams), get-starter (webpack config, `next build` on 16), brijr, tsuki, ncaam,
  divyam, lucasvalbuena (`priority`).
- **migrations.** M: aliasvault, tegonal (prodMigrations), jherr, aigc-weekly, divyam, lucasvalbuena (deploy runs
  `payload migrate`). N: brijr, fluid, get-starter, wdcc (pg, no migrations), aspa (never migrated on deploy); 9d8dev
  (not run by the engine, E5). n/a: payloadcms, ausco, food (MongoDB). P: sts (`build:db` migrates, `build` doesn't;
  the Vercel build command is in its settings).
- **lockfile.** N: get-starter (no lockfile). M: the other 28 (makerkit's `catalog:` pins confirmed).
- **readme.** N: tsuki, ncaam, makerkit's app, wdcc. P: ausco (a BUGS list on top, never says what it is). M: the
  other 19.
- **cache-components.** M: next16-airline, next16-commerce, tsuki, fluid, streamystats, haroldadmin, ncaam, mcp-chat,
  chatbot, cheghadr, journal, salancy, portfolio-blog (+ makerkit, not run). n/a: luno. N: none found.
- **media-storage.** M: wdcc, jherr, payloadcms, tegonal, fluid, aigc-weekly, brijr, ausco, divyam (+ 9d8dev).
  N: get-starter, aspa, lucasvalbuena (+ food). P: aliasvault (sqlite and disk uploads on a mounted Docker volume).
  n/a: sts.
- **tracked-secrets** (v4 rule, a tracked env file a program loads). N: brijr (`.env.docker`), tegonal
  (`docker-compose/.env`), aspa (`.env.development`), makerkit (`apps/web/.env*`): the verifier changed all four
  from M; none is a live key. M: the other 25.
- **secrets-history.** N: jherr (a pulled `.env.production`), saas-starter (Stripe test keys in the README), ausco
  (a MongoDB URI with credentials), brijr (a billing-portal token in a saved HTML page). P: commerce and streamystats
  (verifier changed N→P: a CORS-scoped storefront token; a self-host default SECRET_KEY_BASE), get-starter (a sample's
  generated secret), payloadcms (a third party's expired JWT in a docs dump), tegonal (dev-only keys). M: the other 20.
- **vulns.** N: all 29 (critical/high advisories in every lockfile on 2026-12-12; get-starter has no lockfile).
- **env-vars.** N: streamystats (a non-public variable read in a client component). M: the other 26.
- **secret.** N: jherr (`|| 'set-a-secret-in-your-env'`). P: lucasvalbuena (a literal fallback, but production throws
  without the variable). M: the other 12 run + 9d8dev and food.

**Labels that need a person:** env-example tsuki, makerkit, haroldadmin; migrations sts; readme ausco; media-storage aliasvault;
secrets-history commerce, streamystats, get-starter, payloadcms, tegonal; secret lucasvalbuena. Also for a person:
the verifier's six label changes listed above.

## 6. Decisions (owner's rule, 2026-12-12) and engine asks

The rule: take the answer the cited source supports; where it is silent, the one that never passes what it couldn't
measure.

1. **Safe moves:** done in PR 80 (`security-source`). Every moved item is should in v1 by the bar (section 5).
2. **vulns: the rule and the "every lockfile has an advisory" case.** The rule stays "a critical or high advisory,
   fixed or not". OWASP Top 10:2025 A03 (Description, "You are likely vulnerable if") counts software that is
   vulnerable, unsupported or out of date, with no fix-available condition, and says to migrate when patching isn't
   possible (How to prevent). GitHub's Dependabot alerts (About Dependabot alerts, Understanding alerts) show the
   fixed version "when available", so an alert stands without one. When every lockfile has one, the item fails and
   says so: each advisory with the version that fixes it, or "no fixed version yet". It never passes. Strength stays
   `external`, since the verdict rests on OSV's advisory data. It ships as should because there are 0 confirmed met labels.
3. **secrets-history strength:** `substance`, not `external`. packs/README.md (Strength) calls a run of the tool
   substance, and this item runs gitleaks itself.
4. **payload/auto-login:** a must needs real labels, and fixtures alone don't count. The item would ship as **should**.
   Its basis is Payload's docs, Authentication › Auto-Login: "The recommended way to use this feature is behind an
   Environment Variable" (the example guards it with `NODE_ENV === 'development'`). It isn't built on this branch:
   it is a new item, left as a follow-up.
5. **Community health files beyond SECURITY.md:** they stay out. GitHub's community health files serve public
   repositories that take outside contributions, which no source requires of a business's site. SECURITY.md is in
   (should) for its reporting channel.
6. **env-example on a repo that reads no variables:** `na`. There is nothing to list, and a pass would claim an
   example it never checked. The changelog kind is `tightened`, the nearest of the defined kinds: fewer repos count
   as met, though none becomes not met.
7. **env-example and optional variables:** listed too. jherr's optional `BLOB_READ_WRITE_TOKEN` is not met, like the 7
   repos whose only missing variables have defaults. The `why` now says a defaulted variable is otherwise never found.
8. **The web app's catalog** is regenerated on this branch (`apps/web`, `bun scripts/catalog.ts`).

**Engine asks (for the engine session; written precisely, not done here)**
- E1 `engine/core/catalog/model.ts` `fixtureProblems`: `codeOf` follows a pack's shared modules, so an item whose own code never returns `na` is asked for an `na` fixture because a sibling's helper in the same module does: `code-quality/typecheck` (via `repo-run.ts` → `linters.ts`), `payload/live-preview` and `payload/redirects` (via `apps.ts`'s `perPayloadAppOrNa`, which they don't call). Fix: scan only the functions the item's script reaches, or accept an `// returns-na: no` marker in the item's check.ts.
- E2 the same function reads a `manual:` list as a path to the `manual` state and asks for a `manual` fixture (`nextjs/global-error`). Same as Lawful's E3: ask for one only when the script returns `manual`.
- E3 done: `manual` came with PR 72; `payload/secret` returns `manual` when the secret reads a value defined in another file.
- E5 stack matching: a `payload` (or any) dependency range of `latest`, or a pnpm `catalog:` range, matches no `stacks`
  entry, so the stack's items silently don't run. Read the version from the lockfile (as `framework-current` does), and
  never drop a stack item silently: an unreadable range is an `error` on the cell.
- E6 done here (`fix(sdk)`): `versionOf` keeps a range's prerelease tag (`15.0.0-canary.53`), and `atLeast` takes the
  first prerelease of each channel that had a change. Only `nextjs/apis-current` calls them. The stack match (E5) still
  reads ranges itself.
- E4 `standards sources`: 33 locked pages of these packs read as changed (likely dynamic page bytes). A content-only hash (main text, without navigation and build ids) would make "changed" mean changed.
