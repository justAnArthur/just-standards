# Found: the review of the checks

Found answers "Can search engines and AI agents find, read and cite it?" Its packs are `seo`, `ai-visibility`, `sharing`, `i18n` and `local-business`. This review was made on branch `claude/review-found-96eb94` on 2026-12-12, against the model in `packs/README.md` and the architecture's decisions R1–R15, O1–O15 and B1.

## The bottom line

- **The musts failed well-run sites for reasons their sources don't back.** The first run on 22 real sites showed false positives in 10 of the 14 musts. The causes:
  - firewalls refusing the checker's spoofed crawler user agents;
  - redirects by the checker's country;
  - title and description lengths that Google never set;
  - a missing `og:type`, which the Open Graph protocol reads as `website`;
  - noindex pages that only links reach;
  - duplicates rightly naming their original as canonical;
  - HTML without a `<body>` tag;
  - Apple's `/mac/` path read as the Macedonian language.

  Each must now fails only the defect its source names. The rest is reported under "to improve", which counts in neither X nor Y.
- **Three musts became shoulds.** Google says none of these is required: `seo/sitemap` (a small, well-linked site may not need one), `seo/canonical-host` (search engines pick a canonical themselves), and the 1200×630 shape of `sharing/og-image`, which moved to the new should `sharing/og-image-shape`.
- **Six items were added:** `seo/crawlable-links`, `seo/link-text`, `seo/structured-data`, `seo/snippets`, `ai-visibility/markdown` and `sharing/og-image-shape`.
- **Two AI items declared `cost: free` while calling the judge.** These are `ai-visibility/answers` and `local-business/hours-current`, which call it through `askAbout`. Both are fixed. The validate scan misses this path; it is written up for the engine.
- **The precision bar decides v1's severity.** A must stays must only with zero false positives on at least 5 confirmed met and 5 confirmed not-met labels, as an independent verifier re-checked them live. Only `sharing/og-image` reaches it (6 met, 9 not met). The other eleven Found musts ship as should in v1, with a `severity` changelog entry: "back to must when it has the labels" (see "The bar").
- **A check never passes what it couldn't measure.** Where a firewall, a JavaScript shell or a page the visit couldn't render keeps part of a cell from being measured, the cell is `manual`, and with nothing measured it is an `error` (see "Decisions").

The commits, with Conventional Commits scoped `packs`:
- on `claude/review-found-96eb94` (merged): `0e0199b`, the first pass, with sources honoured and new items; `dce5521`, the musts' false positives after the first measurement; `583bcfd`, `seo/snippets`; `9ced92a`, this file and the second measurement; then the PR review's fixes;
- on `review/found-decisions`: the verifier's labels, the bar applied to severity, the check fixes found by the verifier, the decisions below and the re-read sources.

## The references, as read on 2026-12-12

| Reference | What was read | How many checks |
|---|---|---|
| Ora | `https://ora.ai/api/checks` (the catalog the scanner runs: contract 1.42.0, scoring version 3, revision 41) and `https://journey.ora.ai/llms.txt` | 138 checks today (the brief said 127; the catalog has grown) |
| Is Agentic (`vercel:is-agentic` skill) | the skill, `https://is-agentic.com/llms.txt`, `/docs`, `/methodology`, and the public reports of example.com, vercel.com and stripe.com | Ora's checks, grouped as Essential, Recommended and Bonus ("Every check is run and scored by Ora") |
| Is It Agent Ready | `https://isitagentready.com/llms.txt`, and a scan of example.com through `POST /api/scan` | 24 checks in 5 categories |
| llms.txt | `https://llmstxt.org/index.md` (v2.1, modified 2026-11-28) and `/changes.md` | the format, plus Markdown twins and link relations |
| Google Search Central | crawling, indexing, structured data, canonicals, hreflang, sitemaps, robots, snippets, AI features (the pages cited in each item's basis, read today) | by topic, below |
| Lighthouse | `core/config/default-config.js` on GitHub `main` (the SEO and Agentic Browsing categories), the audits' source for `crawlable-anchors` and `link-text`, and the docs pages | 11 SEO audits, 7 agentic-browsing audits |
| Open Graph and X cards | `https://ogp.me/`, LinkedIn's sharing help (`a521928`), and X's summary card with a large image | the four required properties and the optional ones |

## Coverage matrix

The states: **covered** (by the item named), **partial** (the item covers part of it, which part is named), **missing** (a gap, proposed below when worth building), **rejected** (with the reason). Items in other areas are named with their pack.

### Lighthouse: SEO (11 audits)

| Audit | State | By / why |
|---|---|---|
| `is-crawlable` | covered | `seo/indexable` (noindex on the home page and sitemap pages, also as Googlebot), `seo/robots` |
| `document-title` | covered | `seo/titles` |
| `meta-description` | covered | `seo/descriptions` (should: its own text, 70–160 characters) |
| `http-status-code` | covered | `seo/internal-links` (every linked page answers), `seo/sitemap` (a sample answers 200) |
| `link-text` | covered | `seo/link-text` (new, nice; Lighthouse's English and German lists, plus Slovak and Czech) |
| `crawlable-anchors` | covered | `seo/crawlable-links` (new, should; Lighthouse's rules: an `<a>` without `href`, `javascript:`, no URL; `role` and `<a id>` left out) |
| `robots-txt` | partial | `seo/robots` reads groups and rules as RFC 9309 does, but doesn't flag every unparseable line, as Lighthouse does; a line it can't parse is ignored, as crawlers ignore it |
| `image-alt` | covered elsewhere | `accessibility/alt-text` (Usable) |
| `hreflang` | covered | `i18n/hreflang` (codes, fully-qualified URLs, return links; HTML, Link header and sitemap) |
| `canonical` | covered | `seo/canonical-self` (and `seo/canonical-host`) |
| `structured-data` (manual) | covered | `seo/structured-data` (new: parses, schema.org `@context` and `@type`); the content rules by `seo/organization`, `seo/faq`, `seo/breadcrumbs` |

### Lighthouse: Agentic Browsing (7 audits, experimental, Chrome 150+)

| Audit | State | By / why |
|---|---|---|
| `llms-txt` | covered | `ai-visibility/llms-txt` (stricter: Lighthouse only flags a server error, and marks a 404 n/a) |
| `ard-schema` | rejected | ARD v0.91 is a draft catalog for MCP servers and APIs: product surfaces, not a business site |
| `agent-accessibility-tree` | covered elsewhere | Usable: `accessibility/axe` (accessible names, roles) |
| `webmcp-form-coverage`, `webmcp-registered-tools`, `webmcp-schema-validity` | rejected for now | WebMCP is in a Chrome origin trial (149–156); revisit for Converts when it ships |
| `cumulative-layout-shift` | covered elsewhere | Fast: `performance/cwv` |

### Google Search Central

| Topic | Guidance | State | By / why |
|---|---|---|---|
| Crawling | robots.txt (RFC 9309, Google's interpretation) | covered | `seo/robots` (a 404 lets crawlers in, a 5xx shuts them out), `ai-visibility/ai-crawlers` |
| Crawling | Sitemaps: build, location, "do I need one" | covered | `seo/sitemap` (should, since Google says a small, well-linked site may not need one) |
| Crawling | HTTP status codes, soft 404s, 10 redirect hops | covered | `seo/internal-links` (soft 404 probe, more than 10 hops), `i18n/unknown-locale`, Trustworthy `content/not-found` |
| Crawling | Links: crawlable, anchor text | covered | `seo/crawlable-links`, `seo/link-text` |
| Crawling | JavaScript SEO basics | covered | `ai-visibility/server-rendered` |
| Crawling | Fix lazy-loaded content | partial | `server-rendered` compares what a browser shows with the served HTML; content loaded only on scroll isn't triggered |
| Crawling | URL structure | partial | `seo/sitemap` (one spelling per page, no fragment); case and queries are the site's choice |
| Crawling | Redirects (server-side preferred over meta refresh and JavaScript) | missing | meta-refresh and JS-only stubs; proposed below |
| Indexing | Robots meta tag, X-Robots-Tag, noindex | covered | `seo/indexable` |
| Indexing | Snippet controls (`nosnippet`, `max-snippet`, `data-nosnippet`) | covered | `seo/snippets` (new, should) |
| Indexing | Canonicalization: rel=canonical, redirects, none required | covered | `seo/canonical-self` (wrong canonicals fail, missing reported), `seo/canonical-host` (should) |
| Indexing | Mobile-first indexing (same content on mobile) | missing | needs a mobile visit compared with desktop; proposed below |
| Structured data | General guidelines (format, technical, quality) | covered | `seo/structured-data` (technical), `seo/organization` and `seo/faq` (the markup's names and answers on the page) |
| Structured data | Organization (logo, sameAs, contact) | partial | `seo/organization` asks name and url, the name on the page; `sameAs`, logo and contact are not asked (proposed as notes) |
| Structured data | Breadcrumb | covered | `seo/breadcrumbs` |
| Structured data | FAQ | covered | `seo/faq` (Google shows FAQ rich results for few sites since 2023; the item rests on the markup agreeing with the page, which AI answers read) |
| Structured data | Local business | covered | `local-business/locations-schema`, `location-pages`, `hours-current`, `map-link` |
| Structured data | Product, merchant listing, review snippet | missing | needs a store feature (`checkout`, planned in the architecture's §3); a Converts or commerce vertical |
| Structured data | Article, Event, Video | missing | low value for business sites; proposed as later nices |
| Search appearance | Title links | covered | `seo/titles` |
| Search appearance | Snippets and meta descriptions | covered | `seo/descriptions`, `seo/snippets` |
| Search appearance | Site names (WebSite) | covered | `seo/organization` (WebSite with name and url) |
| Search appearance | Favicons | covered elsewhere | Trustworthy: `brand/icons` |
| Search appearance | Images (alt, image SEO) | covered elsewhere | Usable: `accessibility/alt-text` |
| Search appearance | Sitelinks search box | rejected | Google retired it in 2024 |
| Search appearance | AI features and your website | partial | the same best practices: `server-rendered`, `snippets`, `indexable`, `ai-visibility/answers` |
| Page experience | Core Web Vitals | covered elsewhere | Fast: `performance/cwv` |
| Page experience | HTTPS | covered elsewhere | Safe: `security/tls`, `security/headers` |
| Page experience | Mobile-friendly, viewport | covered elsewhere | Usable: `accessibility/viewport` |
| Page experience | Intrusive interstitials | missing | Usable or Converts (a cookie wall or pop-up covering the content); for that area |
| International | hreflang (HTML, headers, sitemap) | covered | `i18n/hreflang` |
| International | Multi-regional and multilingual sites, locale-adaptive pages | covered | `i18n/locales-reachable`, `i18n/copy-language`, `i18n/switcher`, `i18n/unknown-locale` |

### Open Graph and X cards

| Property | State | By / why |
|---|---|---|
| `og:title`, `og:type`, `og:url` (required) | covered | `sharing/og-tags`: a value set must be right; a missing one is reported, as platforms fall back and the protocol reads a missing type as website |
| `og:image` (required) | covered | `sharing/og-image` (must: a real picture every platform shows) |
| `og:image` size and ratio (LinkedIn: at least 1200×627, 1.91:1) | covered | `sharing/og-image-shape` (new, should) |
| `og:image:width`, `og:image:height` | partial | the bytes are measured instead; a tag claiming another size is a forbidden shortcut in the recipe |
| `og:image:alt` | missing | the protocol asks for it when the picture has text; a nice note for `og-image-shape`, not built |
| `og:description`, `og:site_name`, `og:locale` (optional) | covered | `sharing/og-tags` notes |
| `twitter:card` = `summary_large_image` | covered | `sharing/og-tags` note |
| `twitter:image` | covered | `sharing/og-image` judges it like `og:image` |
| X's large card ratio (2:1) | partial | 1.91:1 is checked; X crops a 1.91:1 picture slightly |

### llms.txt (v2.1)

| Part of the proposal | State | By / why |
|---|---|---|
| `/llms.txt` at the root, served as text | covered | `ai-visibility/llms-txt` |
| An H1 naming the project (the only required section) | covered | `llms-txt` (the H1 shares a word with the site's title, site name or host) |
| A blockquote summary | partial | in the recipe; not failed, as the spec doesn't require it |
| `Base URL:` line (v2.1) | covered | `llms-txt` resolves relative links against it |
| H2 sections of file lists, links that answer | covered | `llms-txt` (each link answers 200 with its own page, not the home page or a soft 404; half the navigation's sections linked) |
| "Small enough to fit in context" | covered | `llms-txt` fails a file over 100,000 characters |
| Markdown twins (`page.md`, `index.md`) | covered | `ai-visibility/markdown` (new, nice); `llms-txt` counts a link to a page's twin as covering it |
| `rel="alternate" type="text/markdown"` | covered | `ai-visibility/markdown` (tag or Link header) |
| `rel="describedby"` to the llms.txt | missing | no agent known to read it yet; a note, not built |
| llms.txt in a subpath (`/docs/llms.txt`) | partial | only `/llms.txt` (under the asset's base path) is read |
| `llms-full.txt` | rejected | not in the v2.1 proposal |

### Is It Agent Ready (24 checks)

| Check | State | By / why |
|---|---|---|
| `robotsTxt` | covered | `seo/robots` |
| `sitemap` | covered | `seo/sitemap` |
| `linkHeaders` | partial | Link headers read for Markdown twins and hreflang; discovery headers for APIs are out of scope |
| `dnsAid` | rejected | an IETF draft; no agent resolves it |
| `markdownNegotiation` | covered | `ai-visibility/markdown` |
| `searchForAgents` (`/.well-known/search`) | rejected | a draft; no agent uses it |
| `robotsTxtAiRules` | covered | `ai-visibility/ai-crawlers` |
| `contentSignals` (Cloudflare's `Content-Signal:` in robots.txt) | rejected | a declaration of the owner's preference (training, search, input), with no right or wrong value to fail |
| `webBotAuth` | rejected | for bots that sign requests; informational even there |
| `apiCatalog`, `oauthDiscovery`, `oauthProtectedResource`, `authMd` | rejected | API and login products, not a business website |
| `mcpServerCard`, `a2aAgentCard`, `agentSkills`, `ard`, `personalAgentProtocol` | rejected | agent-product discovery files (drafts) |
| `webMcp` | rejected for now | WebMCP origin trial; revisit for Converts |
| `x402`, `mpp`, `ucp`, `acp`, `ap2` | rejected | agent payments: Converts with a checkout feature |

### Ora (138 checks; Is Agentic scores the same checks)

Of 138: 14 covered, 7 partial, 4 missing, 113 rejected. Most rejections are API, MCP, OAuth, payment and agent-product checks: Ora scores products agents call, while this standard holds a business's website. Those would form a later agent-ready-product pack, outside Found. Emerging checks (Ora's own maturity flag) are rejected until an agent relies on them.

<details><summary>All 138 checks</summary>

| Ora id | Name | Layer | Tier | State | By / why |
|---|---|---|---|---|---|
| `ard-catalog` | ARD discovery | discovery | required | rejected | ARD v0.91 is a draft catalog for agentic resources (MCP servers, APIs): product surfaces, not a business site |
| `ai-catalog-published` | AI Catalog discovery | discovery | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `ard-entries-valid` | ARD entry validity | discovery | recommended | rejected | follows ard-catalog |
| `ard-trust-manifest` | ARD trust manifest | discovery | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `agentic-search-specific` | Developer resource discoverability | discovery | recommended | rejected | developer docs in web search results: developer products, and it needs a search API |
| `brand-search-accuracy` | Brand name discoverability | discovery | required | missing | needs a search API with a quota (runs_on: site); proposed below |
| `sitemap` | Sitemap exists | accessibility | required | covered | seo/sitemap (should: Google says a small, well-linked site may not need one) |
| `content-no-js` | Content without JavaScript | accessibility | required | covered | ai-visibility/server-rendered |
| `bot-detection` | Not blocked by bot detection | accessibility | required | partial | ai-crawlers reports a refusal to some of the checker's crawler user agents (it proves nothing about the real crawler) and gives an error when all are refused |
| `robots-ai-policy-quality` | robots.txt AI crawler policy | discovery | required | covered | ai-visibility/ai-crawlers (search crawlers required, training crawlers reported) |
| `agent-discovery-file` | Agent discovery file | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `agent-skills-index-v2` | Agent Skills index conformance (v0.2.0) | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `a2a-agent-card` | A2A / agent-card | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `mcp-registry-listed` | Listed in MCP registries | discovery | recommended | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `npm-sdk-package` | NPM/PyPI SDK package | discovery | recommended | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `agent-rules-repo` | Agent platform configs | discovery | emerging | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `agent-plugins-repo` | Agent Plugins manifest | discovery | emerging | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `skills-sh-listed` | Listed on skills.sh | accessibility | emerging | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `pricing-md` | pricing.md exists | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `nlweb-schema-feeds` | Schema Feeds | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `mcp-well-known-discovery` | MCP well-known discovery | accessibility | emerging | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `link-headers-discovery` | HTTP Link headers (RFC 8288) | accessibility | emerging | partial | ai-visibility/markdown and i18n/hreflang read Link headers; discovery headers for APIs are out of scope |
| `markdown-url-fallback` | Markdown URL fallback | accessibility | emerging | covered | ai-visibility/markdown (<url>.md) |
| `modular-llms-txt` | Modular llms.txt per product area | accessibility | emerging | rejected | per-product llms.txt files are for documentation sites; the spec's subpath files are noted as an open question |
| `registry-branding` | Registry branding | discovery | emerging | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `chatgpt-app-listed` | ChatGPT app listed | discovery | recommended | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `noindex-directives` | Homepage not hidden from search | discovery | recommended | covered | seo/indexable (home page and sitemap pages) |
| `robots-agent-user-policy` | robots.txt agent-user policy | accessibility | required | covered | ai-visibility/ai-crawlers (ChatGPT-User, Claude-User, Perplexity-User required) |
| `llms-txt-exists` | llms.txt exists | accessibility | required | covered | ai-visibility/llms-txt |
| `llms-txt-formatting` | llms.txt formatting | accessibility | recommended | covered | ai-visibility/llms-txt (H1, links, a size cap of 100,000 characters) |
| `json-ld` | JSON-LD structured data | accessibility | required | covered | seo/organization (presence, name written on the page), seo/structured-data (parses, schema.org types) |
| `pricing-info` | Pricing info accessible | accessibility | required | partial | ai-visibility/answers reads the pricing page with the AI judge; whether prices are reachable belongs to Converts |
| `public-api-docs` | Public API/docs linked from homepage | accessibility | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `agent-instruction` | Agent instruction / when-to-use | accessibility | required | missing | a "when to use" line in llms.txt is AI-judged; proposed below as an llms-txt prompt, not built |
| `skills-sh-quality` | Skills.sh skill quality | accessibility | emerging | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `json-ld-entity-linking` | JSON-LD entity linking (sameAs) | accessibility | recommended | missing | sameAs links: proposed as a note on seo/organization (Google recommends it; not a must) |
| `mcp-tool-descriptions` | MCP tool descriptions | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-param-schemas` | MCP parameter schemas | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-server-identity` | MCP server identity | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `metadata-completeness` | Metadata completeness | accessibility | required | covered | canonical (seo/canonical-self), lang (accessibility/html-lang), og:image (sharing/og-image), og:type (sharing/og-tags) |
| `org-schema-completeness` | Organization schema completeness | accessibility | recommended | partial | seo/organization asks name and url; address and contact are content/facts (Trustworthy) |
| `trust-anchors` | Trust anchor pages | accessibility | required | rejected | about, contact and privacy pages belong to Trustworthy and Lawful (content, legal-eu) |
| `mcp-tool-listing` | MCP tool listing | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-tool-naming` | MCP tool naming | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `llms-txt-links-resolve` | llms.txt links resolve | accessibility | recommended | covered | ai-visibility/llms-txt (links answer 200 with their own page, not the home page or a soft 404) |
| `markdown-link-alternate` | Markdown alternate link | accessibility | emerging | covered | ai-visibility/markdown (rel="alternate" type="text/markdown", tag or Link header) |
| `markdown-frontmatter` | Markdown frontmatter metadata | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `redirect-hygiene` | Redirect hygiene | accessibility | recommended | missing | meta-refresh and JavaScript-only redirect stubs: proposed below (seo, should) |
| `page-token-budget` | Page token budget | accessibility | recommended | rejected | business pages rarely pass 100,000 characters of text; a documentation concern |
| `content-start-position` | Content starts near the top | accessibility | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `code-fence-validity` | Code fence validity | accessibility | emerging | rejected | documentation sites |
| `docs-auth-gate` | Content behind auth | accessibility | recommended | partial | seo/internal-links reports links answering 401 or 403 |
| `public-api` | Public API with reachable endpoints | usability | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `openapi-spec` | OpenAPI spec published | accessibility | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `oauth-support` | OAuth 2.0 support | usability | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `scoped-permissions` | Scoped permissions | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `developer-portal` | Developer portal | accessibility | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-auth-mechanism` | MCP auth mechanism | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-oauth-metadata` | MCP OAuth metadata | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-pkce-s256` | MCP PKCE S256 support | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mpp-support` | MPP payment protocol | payments | required | rejected | rejected: agent payment protocols belong to Converts with a checkout feature, not Found |
| `x402-support` | x402 payment protocol | payments | required | rejected | rejected: agent payment protocols belong to Converts with a checkout feature, not Found |
| `onboarding-friction` | Agent onboarding friction | usability | recommended | rejected | sign-up flows: Converts (journey kind, January) |
| `web-bot-auth-directory` | Web Bot Auth directory | usability | emerging | rejected | a directory for bots that sign their requests; a site publishes none |
| `api-catalog-rfc9727` | API catalog (RFC 9727) | accessibility | emerging | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `oauth-protected-resource` | OAuth Protected Resource metadata (RFC 9728) | usability | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `ucp-support` | UCP - Universal Commerce Protocol | payments | required | rejected | rejected: agent payment protocols belong to Converts with a checkout feature, not Found |
| `acp-support` | ACP - Agentic Commerce Protocol | payments | required | rejected | rejected: agent payment protocols belong to Converts with a checkout feature, not Found |
| `agent-wallet-checkout` | Agent wallet checkout | payments | required | rejected | rejected: agent payment protocols belong to Converts with a checkout feature, not Found |
| `auth-md-exists` | auth.md exists | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `auth-md-structure` | auth.md structure | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `auth-md-walkthrough-simulation` | auth.md walkthrough simulation | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `agent-auth-discovery-metadata` | Agent auth discovery metadata | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `agent-auth-www-authenticate` | Agent auth WWW-Authenticate hint | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `agent-auth-endpoints-reachable` | agent_auth endpoints reachable | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-discovery` | Personal Agent Protocol discovery file | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-issuer-binding` | PAP issuer binding | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-auth-config` | PAP sign-in and extension config | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-interfaces` | PAP API and agent entries | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-endpoint-enforcement` | PAP endpoints reject unauthenticated agents | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `pap-cross-protocol` | PAP agrees with ARD and auth.md | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `mcp-server` | MCP server / manifest | usability | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-error-handling` | MCP error handling | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-transport-modern` | MCP modern transport | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `webmcp` | WebMCP support | usability | required | rejected | WebMCP is a W3C community-group draft in a Chrome origin trial (149-156); revisit for Converts when it ships |
| `webmcp-schema-validity` | WebMCP schema validity | usability | recommended | rejected | follows webmcp |
| `webmcp-schema-quality` | WebMCP schema detail | usability | recommended | rejected | follows webmcp |
| `webmcp-stub-detection` | WebMCP real tools | usability | recommended | rejected | follows webmcp |
| `webmcp-entry-point` | WebMCP entry point | usability | recommended | rejected | follows webmcp |
| `webmcp-naming` | WebMCP tool names | usability | recommended | rejected | follows webmcp |
| `webmcp-annotations-present` | WebMCP read-only hints | usability | recommended | rejected | follows webmcp |
| `webmcp-annotation-mismatch` | WebMCP honest hints | usability | recommended | rejected | follows webmcp |
| `webmcp-untrusted-content-hint` | WebMCP untrusted content hint | usability | recommended | rejected | follows webmcp |
| `webmcp-consequential-hint` | WebMCP consequential hint | usability | recommended | rejected | follows webmcp |
| `webmcp-coverage` | WebMCP coverage | usability | recommended | rejected | follows webmcp |
| `markdown-negotiation` | Markdown agent docs | accessibility | emerging | covered | ai-visibility/markdown |
| `markdown-negotiation-vary` | Markdown content negotiation (acceptmarkdown.com) | accessibility | recommended | covered | ai-visibility/markdown (Accept: text/markdown with Vary: Accept) |
| `rate-limit-headers` | Rate limit response headers | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `idempotency-key-support` | Idempotency-Key support | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `json-error-responses` | JSON error responses | usability | required | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `api-error-model` | REST typed error model | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `api-versioning-policy` | REST versioning / deprecation policy | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `pagination-shape` | REST pagination pattern | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `async-job-pattern` | REST async-job pattern | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `cli-tool` | CLI tool available | usability | recommended | rejected | rejected: developer-product distribution (registries, packages, app stores), not a website |
| `nlweb-ask` | NLWeb /ask endpoint | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `nlweb-streaming` | NLWeb streaming (optional) | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `response-schema-coverage` | REST response schema coverage | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-tool-annotations` | MCP tool annotations | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-instructions` | MCP server instructions | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-tool-disambiguation` | MCP tools are distinguishable | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-output-schema` | MCP tool output schemas | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-server-card` | MCP server-card.json | usability | emerging | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-multi-surface-coverage` | Product + docs MCP coverage | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `sandbox-environment` | Sandbox / test environment | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-resource-listing` | MCP resources exposed | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `graphql-error-type-definition` | GraphQL typed error model | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `graphql-versioning-policy` | GraphQL versioning / deprecation policy | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `graphql-pagination-pattern` | GraphQL pagination pattern | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `graphql-async-job-pattern` | GraphQL async-job pattern | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `graphql-schema-completeness` | GraphQL schema description coverage | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `agent-ua-markdown` | Bot-UA markdown serving | accessibility | emerging | rejected | serving Markdown by user agent is the cloaking the standard forbids; Accept negotiation is ai-visibility/markdown |
| `agent-friendly-404` | Agent-friendly 404s | usability | recommended | partial | a real 404 is content/not-found and seo/internal-links (soft 404); a Markdown error body is rejected as emerging |
| `ax-document-structure` | Accessible document structure | usability | emerging | rejected | the accessibility tree is Usable (accessibility pack) |
| `ax-native-controls` | Native interactive controls | usability | emerging | rejected | Usable (accessibility) |
| `ax-accessible-names` | Accessible names on controls | usability | emerging | rejected | Usable (accessibility/axe) |
| `ax-form-labeling` | Form control labeling | usability | emerging | rejected | Usable (accessibility/axe) |
| `ax-tree-injection-safe` | Accessibility-tree injection safety (bonus) | usability | emerging | rejected | Usable; emerging |
| `mcp-app-registry` | MCP Apps support | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `a2ui-support` | A2UI / generative UI support | usability | emerging | rejected | rejected for now: Ora marks it emerging (a draft protocol, little adoption); revisit when an agent relies on it |
| `mcp-apps-ui-quality` | MCP Apps UI quality | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-apps-checkout-view` | MCP Apps checkout view | usability | emerging | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-view-domain` | MCP App view reachable | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-view-csp` | MCP App view CSP | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `api-schema-analysis` | API schema complexity analysis | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `agent-crawler-reachability` | Agent crawler reachability | accessibility | recommended | partial | ai-visibility/ai-crawlers: robots.txt judged; a refusal to some of the checker's user agents is reported, to all an error, cloaking fails |
| `function-calling-compat` | Function calling compatibility | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
| `mcp-resource-quality` | MCP resource quality | usability | recommended | rejected | rejected: an API, MCP or agent-product surface, not a business website (a later agent-ready-product pack, outside Found) |
</details>

## What changed

Each change says its kind (`changelog` `change`) and the item's new version. The pack changelogs (`seo` 8, `ai-visibility` 9, `sharing` 6, `i18n` 8, `local-business` 7) carry the same.

### Musts held to their sources

| Item | Version | Kind | What and why |
|---|---|---|---|
| `seo/titles` | 2 → 3 | fixed-false-positive | Now a script. It fails a missing, blank or placeholder title, the site name alone on an inner page, or one template title on most pages (WCAG 2.4.2, Google's title-link guidance). A title outside 10–70 characters, or shared by a few pages, is reported: Google sets no length (Apple's "Apple", Stripe's "Legal" and gov.uk's long manual titles failed before). |
| `seo/indexable` | 2 → 3 | fixed-false-positive | Now a script. It judges the home page and the sitemap's pages; a noindex page reached by links alone is kept out of search on purpose. Five pages are fetched again as Googlebot: a 200 with noindex fails, and a refusal to the checker's address isn't judged (HN answers a spoofed Googlebot 419). `noindex` and `none` count as whole directives only, so `max-image-preview:none` is no noindex. |
| `seo/internal-links` | 3 → 4 | fixed-false-positive | Fails 4xx, 5xx, no answer, a loop, or more than the 10 hops Google follows. Reported instead: a chain that lands, and a 401 or 403 (a login, a firewall). Hops off the site (a job board, an SSO server) aren't counted. |
| `seo/canonical-self` | 2 → 3 | fixed-false-positive | Google: "none of them are required". It fails a canonical naming another page, or two that differ. A page with no canonical, or a relative one, is reported. A URL with a query may name its URL without it. A copy (90 % of its own words in the page it names, like Starbucks' old store URLs) may name its original; a thin page whose few words are the layout's is no copy. |
| `seo/robots` | 4 → 5 | fixed-false-positive, tightened | A 404 lets every crawler in, and passes (RFC 9309 §2.3.1.3). A 5xx shuts them all out, and fails (§2.3.1.4, was an error). Reported instead: no `Sitemap:` line, a broken one, and robots.txt served as HTML. Still failed: a site-wide Disallow for `*`, Googlebot or Bingbot, and sitemap URLs that robots.txt disallows. |
| `ai-visibility/ai-crawlers` | 2 → 3 | fixed-false-positive | The must is what robots.txt declares to the AI search crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot) and to the assistants that fetch for a person (ChatGPT-User, Claude-User, Perplexity-User). Training crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended) are the owner's choice: OpenAI, Anthropic, Google and Apple say blocking them leaves search alone. A refusal or challenge to some of their user agents from the checker's address is reported, since firewalls refuse an impersonator and let the real crawler in (Berkshire, HN, Starbucks). A refusal to every one is an error: it can't be told from a "block AI bots" switch. Another page than a browser gets (cloaking) still fails. |
| `ai-visibility/server-rendered` | 4 → 5 | fixed-false-positive | A page with no h1 is no finding here; that is `seo/one-h1`'s job (Berkshire). An h1 a browser shows that the HTML lacks still fails. The browser's text is its `innerText`, so a consent panel hidden in the DOM doesn't count. A page without a `<body>` tag (danluu.com, valid HTML) is read as a browser reads it. What Googlebot and GPTBot get is reported. |
| `sharing/og-image` | 3 → 4 | loosened | The must is a picture every platform shows: absolute, answers 200, a PNG, JPEG, WebP or GIF by its bytes, at most 5 MB (LinkedIn's limit), not a blank. The shape moved to `og-image-shape`. An image answering 401 or 403 to the checker is reported, not judged. |
| `sharing/og-tags` | 3 → 4 | fixed-false-positive | Fails a wrong value: `og:url` naming another page (Starbucks' points at an Azure staging host), an invalid `og:type`, or a placeholder or site-name `og:title`. Reported instead: missing tags (platforms fall back, and the protocol reads a missing type as website), lengths, `og:description`, and an inner page with the home page's `og:title`. Namespaced types (`product.item`) are valid. |
| `i18n/hreflang` | 3 → 4 | fixed-false-positive, tightened | Reads the three equivalent ways: HTML, Link header and sitemap. An x-default naming the page counts as the page listing itself. Reported instead: no x-default (Google only recommends it), `<html lang>` disagreeing (Google doesn't read it), and an alternate that redirects from the checker's location (Stripe and Shopify redirect by country). Newly failed: a relative alternate URL, as Google asks for fully-qualified ones. |
| `i18n/locales-reachable` | 4 → 5 | fixed-false-positive | A language's home that redirects to another of the site's homes is reported (a redirect by country). The language detector is only trusted for languages it has words for, so Apple's Romanian home no longer reads as Portuguese. |
| `i18n/copy-language` | 4 → 5 | fixed-false-positive | The same detector rule. Met and n/a fixtures added. |

### Musts that became shoulds

| Item | Version | Kind | Why |
|---|---|---|---|
| `seo/sitemap` | 2 → 3 | severity, fixed-false-positive | Google: "You might not need a sitemap if your site is small… comprehensively linked". Uppercase paths, query strings and mixed trailing slashes are no longer failed; a `#fragment`, duplicates and two spellings of one page still are. |
| `seo/canonical-host` | 2 → 3 | severity, fixed-false-positive | Search engines pick a canonical themselves. A temporary redirect or an extra hop that still lands on the site is reported. Two hosts answering 200, a host that doesn't answer, and a deep link losing its path still fail. |

### Shoulds and others

| Item | Version | Kind | What |
|---|---|---|---|
| `ai-visibility/llms-txt` | 2 → 3 | fixed-false-positive, tightened | v2.1's `Base URL:` line. A link to a page's Markdown twin covers the page. Newly failed: a link answering the home page or the not-found page with 200, and a file over 100,000 characters. The redirect-to-home test now compares with the origin's root: `resolve('/', url)` resolves under the link's own path, so the old test never fired. |
| `ai-visibility/answers` | 4 | editorial | `cost: model`: it asks the AI judge through `askAbout`. A met fixture with a stand-in judge. |
| `local-business/hours-current` | 3 | editorial | `cost: model`, and a met fixture. |

### Added (version 1)

| Item | Severity | Basis | What it checks |
|---|---|---|---|
| `seo/crawlable-links` | should | Google: link best practices (make your links crawlable) | Every crawled page's links are `<a href>` to web addresses. It fails an `<a>` that `onclick`, `routerLink` or `data-href` makes a link, `href` on another element, and `javascript:` hrefs. |
| `seo/link-text` | nice | Google: anchor text; Lighthouse `link-text` | Internal links have text (or an image `alt`, a title, a label) that isn't a generic "read more" or "Čítať viac". |
| `seo/structured-data` | should | W3C JSON-LD 1.1; Google: general structured data guidelines; Lighthouse | Every JSON-LD block parses, and each node has a schema.org `@context` and an `@type`. A site without JSON-LD is n/a. |
| `seo/snippets` | should | Google: robots meta tag (`nosnippet` "will also prevent the content from being used as a direct input for AI Overviews and AI Mode"); AI features | No `nosnippet`, `max-snippet:0` or `data-nosnippet` on the main content of the home page and sitemap pages. |
| `ai-visibility/markdown` | nice | llms.txt (Markdown twins, `rel="alternate"`); RFC 9110 (Accept, Vary); RFC 7763 | The home page (and the first crawled pages) have a Markdown version: by `Accept: text/markdown` with `Vary: Accept`, a `rel="alternate" type="text/markdown"` link, or `<url>.md`. It must be Markdown, not HTML, and say what the page says. |
| `sharing/og-image-shape` | should | LinkedIn: at least 1200×627 at 1.91:1; OGP structured properties | Pictures are 1200×630 or larger at that shape (±5 %). Pages of different kinds don't all share one picture. It takes the alias `sharing/og-image-size`. |

Every new item has a recipe with "Owning layer" and "Forbidden shortcuts", a met fixture, a `junk:` fixture, and its `na` path where its script returns one. None is a must, so none needs `verify.md`. The rubrics of the musts that changed were updated with them.

### Fixtures

- `standards validate --warnings` lists no Found item: every item has met, junk and its own `na` fixtures.
- The three AI items (`answers`, `hours-current`, `copy-language`) reach a pass through a stand-in judge. Their tests point `STANDARDS_CLAUDE_BIN` at a script that answers one verdict (`judge.ts`, copied in each of the three packs until the SDK carries one). The fixtures set `cost: model` on the item, ready for the `ai()` guard of row 7.


## For other areas

| Finding | Belongs to | Note |
|---|---|---|
| Trust pages (about, contact, privacy with real text), Ora's `trust-anchors` | Trustworthy (`content`), Lawful (`legal-eu/privacy`) | agents check these before recommending a business |
| Prices reachable (a pricing page, or `Offer` with price and currency), Ora's `pricing-info` | Converts | `ai-visibility/answers` reads the pricing page with the AI judge, but whether the price is there is Converts' question |
| Name, address and phone in JSON-LD the page shows | Trustworthy: `content/facts` (already there) | `seo/organization` asks name and url only, to avoid a second must on the same facts |
| `http://` answering 200 beside `https://` (dpb.sk) | Safe (`security/tls` or `security/headers`) | `seo/canonical-host` (now a should) still reports it; the security of serving plain HTTP is Safe's |
| Intrusive interstitials (a cookie wall or pop-up over the content) | Usable or Converts | Google's page experience guidance |
| The accessibility tree as agents read it (Ora's `ax-*`, Lighthouse `agent-accessibility-tree`) | Usable (`accessibility`) | already `accessibility/axe` |

## Asks for the engine and the SDK

Written in full in the shared notes, `found-engine-asks.md`:

1. `validate`'s AI scan misses `askAbout`.
2. An SDK fake judge for met fixtures. Done: `just-standards/sdk/testing/judge` (PR #72), and the packs import it.
3. One robots.txt parser in the SDK, instead of two copies.
4. A `manual:` list for `ai-crawlers` ("the firewall lets the real crawlers in") and `structured-data`, once the `manual` state ships.
5. `isLanguage` accepting ISO 639-2 bibliographic codes, which turned Apple's `/mac/` into Macedonian. Fixed in this review (RFC 5646 §2.2.1).
6. `detectLanguage` guessing a language it has no words for.
7. `resolve('/', url)` is not the origin's root.
8. `same_for_ua` spoofing crawlers from the checker's address.

Point 4: the `manual` state has shipped, and the Found items now return it where a firewall keeps part of a cell from being measured (decision 2). A crawl that follows a link onto another host (an SSO sign-in page) kept that page as the site's; `sampled` now leaves it out (fixed in this review).

## Proposed, not built

| Proposal | Severity | Why not now |
|---|---|---|
| `seo/redirect-stubs`: no meta-refresh or JavaScript-only redirect pages in the crawl (Ora `redirect-hygiene`, Google's redirects guide) | should | needs the crawl to keep pages that answer 200 with a refresh; a small engine change (the crawl drops them today) |
| `seo/mobile-parity`: the mobile page has the desktop page's main content (Google mobile-first indexing) | should | needs a mobile browser visit compared with desktop, which doubles the browser time of the free scan |
| `ai-visibility/brand-search`: the site is in the top results for its own name and main product (Ora `brand-search-accuracy`) | should | needs a search API and a quota (`runs_on: site`) |
| `ai-visibility/llms-txt` judging the summary as "when to use" guidance (Ora `agent-instruction`) | nice | an AI-judged prompt; cost and a prompt to review |
| `seo/organization` notes for `sameAs`, `logo`, `contactPoint` (Ora `json-ld-entity-linking`, `org-schema-completeness`) | notes | reported, never failed; an editorial follow-up |
| A store vertical: `Product` with `Offer` price and currency, merchant listing (Google) | must in the vertical | needs the `checkout` feature (architecture §3) |

## The precision bar

**How it was measured.** On 2026-12-12, every Found item ran with the CLI (`standards check --json`) on 28 real sites, live rather than recorded. A recorded corpus (row 9) doesn't exist yet. `ai-crawlers` and `seo/robots` also ran on 8 news and Q&A sites, chosen because many of them block AI bots. The first run, before the fixes, found the false positives listed under "What changed".

- **The sites:** alza.sk, anthropic.com, apple.com, basecamp.com, berkshirehathaway.com, billa.sk, bratislava.sk, danluu.com, mojadm.sk, dpb.sk, example.com, gov.uk, news.ycombinator.com, kfc.sk, lidl.sk, llmstxt.org, mcdonalds.sk, mozilla.org, ora.ai, shopify.com, sixt.sk, starbucks.com, stripe.com, vercel.com, visitbratislava.com, web.dev, wikipedia.org and zssk.sk.
- **The news and Q&A sites:** bbc.com, edition.cnn.com, theguardian.com, reuters.com, nytimes.com, washingtonpost.com, medium.com and quora.com.
- **Errors, not labelled:**
  - kfc.sk doesn't resolve, and sixt.sk's certificate doesn't match its name; every item reported `error`.
  - nytimes.com and reuters.com refused the checker's plain request, and washingtonpost.com timed out (ai-crawlers `error`).

**Who labelled.** This session, an agent, proposed every label from the check's evidence. An independent verifier, another agent, then re-checked each proposed label against the live site the same day (curl, urllib and headless Chromium). The verifier's verdicts are below:
- **confirmed:** the verifier reached the same label;
- **disagrees:** the verifier reached the other label;
- **needs a person:** the verifier couldn't tell, or the evidence conflicts;
- **verifier's own verdict:** where this session proposed "needs a person", the verifier's verdict is given apart. It doesn't count toward the bar, because a label proposed as unsure isn't upgraded to reach a count.

On crawl-scope items, "met" means the sample read was clean (10 to 30 pages, given per row in the verifier's notes). It doesn't mean the whole site is clean.

### The bar, and what ships as must in v1

A must ships as must in v1 only when it has zero false positives on at least 5 confirmed met and 5 confirmed not-met labels. A must without the labels ships as should, with a `severity` changelog entry: "back to must when it has the labels". Only `sharing/og-image` reaches the bar.

| Must | Confirmed met | Confirmed not met | False positives (confirmed labels) | v1 severity |
|---|---|---|---|---|
| `sharing/og-image` | 6 | 9 | 0 | **must** |
| `seo/indexable` | 6 | 3 | 0 | should (v4) |
| `seo/robots` | 5 | 4 | 0 | should (v6) |
| `seo/internal-links` | 5 | 1 | 0 | should (v5) |
| `seo/titles` | 6 | 2 | 0 | should (v4) |
| `seo/canonical-self` | 24 | 0 (1 disagrees: a miss) | 0 | should (v4) |
| `ai-visibility/ai-crawlers` | 6 | 3 | 0 | should (v4) |
| `ai-visibility/server-rendered` | 6 | 2 | 0 | should (v6) |
| `sharing/og-tags` | 6 | 1 | 0 | should (v5) |
| `i18n/hreflang` | 3 | 2 | apple (fixed) | should (v5) |
| `i18n/locales-reachable` | 5 | 0 | apple (fixed); mozilla, the verifier disagrees (below) | should (v7) |
| `local-business/locations-schema` | — | — | — (no site in the corpus has locations) | should (v4) |

### Per must: the verifier's verdicts

| Must | Confirmed met | Confirmed not met | Disagrees | Needs a person | Verifier's own verdict (proposed "needs a person") |
|---|---|---|---|---|---|
| `seo/indexable` | basecamp, mozilla, stripe, vercel, web.dev, wikipedia | anthropic (`/legal/inbound-services-agreement` in the sitemap, `noindex, nofollow`), billa (sitemap products with `noindex,nofollow`), gov.uk (tribunal decisions in the sitemap, noindex) | — | — | — |
| `seo/robots` | cnn, medium, quora, vercel, stripe | bbc (`Disallow: /newsround`, /newsround pages in the sitemap), gov.uk (`/search/all` in the sitemap and disallowed), shopify (`*/webinar/record-attendance$`), nytimes (`/wirecutter/data-requests`) | — | reuters (Googlebot's own disallows; every sitemap answers 401, so conflicts can't be checked) | guardian: met (robots.txt 200 to urllib, 419 sitemap URLs, 0 disallowed) |
| `seo/internal-links` | basecamp, mozilla, stripe, vercel, web.dev | danluu (`/no-slow/` links `github.com/danluu/fre/` without a scheme, a 404) | — | shopify (not reproduced: about 870 blog links, no 404), zssk (`/sparnight-and-sparday-pkp/` is a 404, but no page linking to it was found), alza (Cloudflare challenge) | — |
| `seo/titles` | basecamp, mozilla, stripe, vercel, web.dev, gov.uk | danluu (the home page has no `<title>`; the posts have titles), berkshire (`/wesco/WescoHome.html` has none) | — | hn (the titleless pages found are noindex login interstitials, disallowed in robots.txt) | lidl: met (the check had failed `/mla/`, a link that redirects to the sign-in page on accounts.lidl.com: fixed, see below); starbucks, mojadm.sk: needs a person (titles set by JavaScript, decided below); apple: needs a person (`/shop/browse/overlay/store/specialist`, a modal fragment with an empty title even when rendered: is a fragment a page?) |
| `seo/canonical-self` | anthropic, apple, basecamp, berkshire, billa, bratislava, dpb, example, gov.uk, hn, lidl, llmstxt, mcd, mojadm, mozilla, ora, shopify, starbucks, stripe, vercel, visitbratislava, web.dev, wikipedia, zssk | — | danluu: not met (`/simple-architectures/` names `/simple-architecture`, a 404; the check missed it, now fixed) | alza (challenge) | — |
| `ai-visibility/ai-crawlers` | anthropic, apple, mozilla, stripe, billa, medium (training crawlers only) | bbc, cnn, quora (search and assistant agents disallowed) | — | — | guardian: not met (`Disallow: /` for PerplexityBot, Claude-SearchBot, Claude-User) |
| `ai-visibility/server-rendered` | anthropic, apple, billa, mozilla, mcd, basecamp | mojadm.sk (product pages serve 0 words, render about 3,000), lidl (product pages serve 26 % and 48 % of the rendered words) | — | example.com (are translations of the served sentence drawn by `/s.js` missing content?) | starbucks: not met (`/menu` serves empty HTML and renders by JavaScript: no 403 was involved, as this review had said); bratislava: needs a person (a search page drawn by JavaScript) |
| `sharing/og-image` | anthropic, basecamp, gov.uk, mozilla, shopify, stripe | berkshire, danluu, example, hn (no og:image), apple, ora (the og:image answers 404), billa (relative), bratislava, mcd (empty) | — | alza (challenge) | — |
| `sharing/og-tags` | anthropic, apple, basecamp, stripe, vercel, mozilla | starbucks (og:url on an Azure staging host, og:type `company`) | — | — | — |
| `i18n/hreflang` | shopify, stripe, zssk | web.dev (`pt-BR-cn`, `es-419-cn`, two x-defaults), gov.uk (a Welsh version linked, no hreflang) | — | visitbratislava (not reproduced) | apple: met (the check's fail was the engine reading `/mac/` as Macedonian: fixed); mozilla: met, but see below; bratislava: met (hreflang in the sitemap, reciprocal); alza: needs a person |
| `i18n/locales-reachable` | shopify, stripe, visitbratislava, web.dev, zssk | — | mozilla: met (see below) | alza (challenge) | apple: met (the same `/mac/` fix); gov.uk: needs a person (is `/cymraeg` the Welsh home?) |

**Mozilla stays "needs a person" on both i18n items.** The verifier read the alternates of `/en-US/`. The check reads the root, which answers the checker with 200 and no redirect. On the root, the "Mozilla Global" page lists 81 hreflang alternates, among them `ach`, `br`, `km`, `mk`, `scn` and `tl` (re-fetched 2026-12-12). Each of those answers the checker with a 302 to `/en-US/`, and `/scn/` ends in a 404. The localized homes such as `/de/` don't list the root among their alternates, so the root's set isn't reciprocal. That is what the check failed. Whether the root's page is what Google's crawler gets from its own address can't be told from here, so neither the check's label nor the verifier's counts. The check wasn't changed: it already counts only the locales a page offers, and these are offered on the root.

### What the fixes changed (2026-12-12, tests that failed before and pass after)

- **`/mac/` is no Macedonian** (engine `isLanguage`). A three-letter code is a language tag only for a language without a two-letter code (RFC 5646 §2.2.1). `mac` and `ara` are ISO 639-2 spellings of `mk` and `ar`, so apple.com's Mac link no longer declares a language. Live, `i18n/hreflang` and `i18n/locales-reachable` now pass apple (137 locale homes answer 200). The `multilingual` feature reads the same languages.
- **A link that leaves the site isn't the site's page** (engine `sampled`). Lidl's `/mla/` redirects to the sign-in page of accounts.lidl.com, which has no title. Live, `seo/titles` now passes lidl (18 pages).
- **A canonical to a URL answering 404 fails, even on a page found by a link** (`seo/canonical-self`). The crawl keeps link-found pages that name another canonical out of page standards, and those are the very pages this item judges, so it now reads them. A fixture like danluu's `/simple-architectures/` fails. Live, danluu's 20-page sample didn't include that post, so the cell still depends on the sample.
- **A `<title>` in a page that leaves out `<head>`** (`seo/titles`). HTML allows a page to leave `<head>` out, and danluu.com's posts do. Their titles count now. Live, danluu fails on the home page alone, as the verifier found.

- **The crawl keeps a page whose redirect only respells its own URL** (engine, review of PR #89). The crawl used to drop a page found by a link when its redirect landed on another spelling of its own URL: `/about` → `/about/`, an added `www.`, `http` → `https`, or a preview's alias. It took that page as already seen. Previews lost every link-found page this way. The fix changes production crawls too: their samples can now hold more pages, and those pages are held to each crawl item's expectations, so a site may fail on a page the sample left out before. Every pack with a crawl-scope item records it as `tightened`: accessibility 8, ai-visibility 11, content 13, i18n 11, lawful-de 2, lawful-eu 2, local-business 9, performance 10, security 12, seo 11 and sharing 9.

## Decisions (2026-12-12)

Each open question is settled on what its cited source says. Where the source is silent, the answer is the one that never passes what the check couldn't measure.

1. **Titles set only by JavaScript.** Google's "Understand JavaScript SEO basics" says "You can use JavaScript to set or change the meta description as well as the `<title>` element". `seo/titles` reads the HTML as served, so it may claim only what that HTML shows. A page served as a shell that a script draws (under 20 words of text as served, with a script) and serving no title, or one template title shared by shells alone, isn't failed for its title. The served title is read first: a placeholder ("React App") still fails, and a title of the page's own is judged as it is. It is left to a person (`manual`: open it in a browser). A site whose every page is a shell is an `error`. A page with real text and no title still fails (danluu's home page). Live: starbucks `manual` (4 menu pages), mojadm.sk `error`.
2. **A firewall's answers to the checker.** The `manual` state has shipped. Where a firewall, or a page the visit couldn't render, keeps part of a cell from being measured, the cell is `manual`, never a pass ("a met item never claims more than it checked", packs/README.md). Where nothing could be measured, it is an `error`. This applies to:
   - ai-crawlers: some crawlers refused or challenged, or a browser turned away so cloaking can't be compared;
   - indexable: Googlebot's page refused to the checker (Search Console's URL Inspection);
   - og-image: a picture answering 401 or 403 (a platform's share preview);
   - server-rendered: short pages not rendered in time;
   - titles: JavaScript shells.

   `seo/internal-links` keeps a 401 or 403 as a note. RFC 9110 says a 401 means the request lacks valid credentials (§15.5.2), and a 403 that the server understood the request and refuses it (§15.5.4). That is an answer, not a broken link, so it was measured.
3. **`seo/canonical-self` without a not-met site.** The verifier found one, danluu, which the check missed because the crawl kept the page out. Fixed (above). The item is should until it has 5 confirmed not-met labels.
4. **`seo/sitemap` and `seo/canonical-host` stay should.** Google's "What is a sitemap" says "You might not need a sitemap if your site is small (about 500 pages or fewer)… comprehensively linked". That makes a sitemap conditional, and a check can't see how comprehensive the linking is. Google's "How to specify a canonical URL" says none of the methods is required. No "found fast" must is added.
5. **llms.txt in subpaths.** llms.txt says a file sits "at the root path /llms.txt of a website or at any subpath", that "a file covers the URLs under its path", and that "agents should use the most specific one". `llms-txt` (v4, fixed-false-positive, with a test) now reads the most specific file covering the asset: under the asset's own path first, then each parent's, up to the root. Before, it read only the asset's own path, so it failed a docs asset at `/docs/` that the root's `/llms.txt` covers.
6. **The FAQ rich result.** Google removed the FAQ rich result in May 2026, and its FAQ documentation now redirects to the updates page. `seo/faq` stays in `seo` (v4, editorial). Its basis is now Google's general structured data guidelines ("Don't mark up content that is not visible to readers of the page", Quality guidelines) and schema.org FAQPage. Its why no longer promises a search feature. It isn't moved to `ai-visibility`, because no cited source says AI answers read FAQPage.
7. **Changed sources, re-read 2026-12-12; locks updated with `standards sources --update`:**
   - **OpenAI's bots page.** It now says robots.txt rules "may not apply" to ChatGPT-User, and that ChatGPT-User "is not used to determine whether content may appear in Search". `ai-crawlers` now reports a ChatGPT-User block instead of failing it (loosened, with a test). OAI-SearchBot stays required: "Sites that are opted out of OAI-SearchBot will not be shown in ChatGPT search answers". Anthropic's and Perplexity's pages still say Claude-User and Perplexity-User follow the site's rules.
   - **Google's build-sitemap guide.** It still gives 50 MB or 50,000 URLs and fully-qualified absolute URLs.
   - **Google's multi-regional sites guide.** It still says to let the user switch the language, not to redirect on a guessed language, and that Google reads the language of the visible content.
   - **schema.org BreadcrumbList, Organization and FAQPage, specialOpeningHoursSpecification, AutoRental and LocalBusiness; Google's Maps URLs guide.** Their definitions, and `api=1` for Maps URLs, are unchanged in substance.
   - **Google's FAQPage guide.** Removed; see 6.
8. **Google's shared training signal.** Not landed yet. `ai-crawlers` will read `__usage_ai-training` as a training crawler when Google documents it.

Still for a person, not settled here: whether a modal fragment fetched by a link is a page (apple's `/shop/browse/overlay/store/specialist`), whether translations a script draws are missing content (example.com), whether a search page drawn by JavaScript counts (bratislava), and whether `/cymraeg` is the Welsh home (gov.uk).

## Where the work is

- **Branches:** `claude/review-found-96eb94` (merged), then `review/found-decisions` for the decisions above, with commits scoped `packs`, `core` and `web`.
- **Checks:** these all pass: `bun engine/cli/standards.ts validate`, `bun test ./packs/seo ./packs/ai-visibility ./packs/sharing ./packs/i18n ./packs/local-business ./engine/core/fix`, `bun run check`, `bun run lint` and `bun run format:check`.
- **The measurement's raw results** are in the session's scratch folder, not in git.
