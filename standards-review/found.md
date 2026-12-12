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
- **The precision bar** (at least 5 met and 5 not-met labels per must, zero false positives) is reached for some musts only. The table below says which; where it isn't, the gap is named.

The commits on this branch, with Conventional Commits scoped `packs`:
- `03ce332`: the first pass, with sources honoured and new items;
- `5e1a2f2`: the musts' false positives, after the first measurement;
- `15af9c6`: `seo/snippets`;
- the last commit: this file and the second measurement.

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
2. An SDK fake judge for met fixtures.
3. One robots.txt parser in the SDK, instead of two copies.
4. A `manual:` list for `ai-crawlers` ("the firewall lets the real crawlers in") and `structured-data`, once the `manual` state ships.
5. `isLanguage` accepting ISO 639-2 bibliographic codes, which turned Apple's `/mac/` into Macedonian.
6. `detectLanguage` guessing a language it has no words for.
7. `resolve('/', url)` is not the origin's root.
8. `same_for_ua` spoofing crawlers from the checker's address.

Point 5 still affects the `multilingual` feature and every `i18n` cell on such a site: until it is fixed, apple.com is wrongly multilingual-with-Macedonian.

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

**How it was measured.** Every Found item ran with the CLI (`standards check --json`) on 28 real sites on 2026-12-12. It was live, not recorded, because the recorded corpus (row 9) doesn't exist yet. Afterwards, `ai-crawlers` and `seo/robots` ran on 8 news and Q&A sites, picked because many block AI bots. The first run (before the fixes) found the false positives listed under "What changed". The tables are the last run, with the fixes in.

- **The sites:** alza.sk, anthropic.com, apple.com, basecamp.com, berkshirehathaway.com, billa.sk, bratislava.sk, danluu.com, mojadm.sk, dpb.sk, example.com, gov.uk, news.ycombinator.com, kfc.sk, lidl.sk, llmstxt.org, mcdonalds.sk, mozilla.org, ora.ai, shopify.com, sixt.sk, starbucks.com, stripe.com, vercel.com, visitbratislava.com, web.dev, wikipedia.org and zssk.sk.
- **The news and Q&A sites:** bbc.com, edition.cnn.com, theguardian.com, reuters.com, nytimes.com, washingtonpost.com, medium.com and quora.com.
- **Errors, not labelled:**
  - kfc.sk doesn't resolve, and sixt.sk's certificate doesn't match its name; every item reported `error`.
  - nytimes.com and reuters.com refused the checker's plain request, and washingtonpost.com timed out (ai-crawlers `error`).

**Who labelled.** Every label below was proposed by this session, an agent, from the evidence. Where the evidence alone wasn't enough, the label was checked against the live site (curl, or a browser), and those are marked "verified". The architecture asks a person to confirm each label (O1); none is confirmed yet. Where the session couldn't tell, the label says "needs a person" and doesn't count.

### Per must: labels and false positives

| Must | Met (proposed) | Not met (proposed) | Needs a person | False positives in the last run | Bar (5 met, 5 not met, 0 FP) |
|---|---|---|---|---|---|
| `seo/indexable` | basecamp, mozilla, stripe, vercel, webdev, wikipedia | anthropic (verified: `/legal/inbound-services-agreement` is in the sitemap with `noindex, nofollow`), billa (verified: sitemap products with `noindex,nofollow`), govuk (a tribunal decision in the sitemap with noindex) | — | 0 | not reached: 3 not met |
| `seo/robots` | reuters (an allowlist: `*` shut, Googlebot and Bingbot open), cnn, medium, quora, vercel, stripe | bbc (verified: `Disallow: /newsround` while the sitemap lists /newsround pages), govuk (verified: `/search/all` in the sitemap and disallowed), shopify (9 sitemap URLs disallowed), nytimes (verified: `/wirecutter/data-requests`) | guardian (robots.txt answers 403 to curl) | 0, after the allowlist fix (reuters failed before it) | not reached: 4 not met |
| `seo/internal-links` | basecamp, mozilla, stripe, vercel, webdev | danluu (verified: `/no-slow/github.com/danluu/fre/` and other relative links missing `https://`), shopify (404s from blog posts), zsr (`/sparnight-and-sparday-pkp/` 404), alza (`/alza-dni-december-…/1-p2.htm` 404) | — | 0 | not reached: 4 not met |
| `seo/titles` | basecamp, mozilla, stripe, vercel, webdev, govuk | danluu (verified: no `<title>` on any page), hn (verified: `/item` answers 200 "No such item." without a title), berkshire (`/wesco/WescoHome.html` has none) | starbucks, mojadm.sk, lidl, apple (titles may be set by JavaScript; the item reads the served HTML) | 0 known; 4 open | not reached: 3 not met, 4 open |
| `seo/canonical-self` | all 26 sites that answered | none in the corpus | — | 0 (the first run failed 9 sites on a missing canonical or a store URL naming its current URL) | not reached: no not-met site |
| `ai-visibility/ai-crawlers` | anthropic, apple, mozilla, stripe, medium (it shuts the training crawlers only: reported), billa | bbc (verified: `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot` disallowed), cnn (verified: one group disallowing every AI agent), quora (verified) | guardian (its robots.txt answers 403 to curl; the check read `Claude-SearchBot` disallowed) | 0 (the first run failed alza on account pages shut to every crawler) | not reached: 3 not met |
| `ai-visibility/server-rendered` | anthropic, apple, billa, mozilla, mcd, basecamp | example.com (verified in a browser: it draws its translations with JavaScript), mojadm.sk (product h1s drawn by JavaScript), lidl (product pages: 32–37 % of the shown words served) | bratislava (its search page drawn by JavaScript: is a search page a finding?), starbucks (the browser visit got a 403: the engine reports it as not met, see the engine asks) | 1 open (starbucks), from the engine's browser kind | not reached |
| `sharing/og-image` | anthropic, basecamp, govuk, mozilla, shopify, stripe, alza | berkshire, danluu, example, hn (no og:image), apple and ora (the og:image answers 404), billa (a relative og:image), bratislava and mcd (an empty og:image) | — | 0 | **reached** (7 met, 9 not met), pending a person's confirmation |
| `sharing/og-tags` | anthropic, apple, basecamp, stripe, vercel, mozilla (the root's og:url names `/en-US/`, the same page: reported) | starbucks (verified: og:url `https://s00106pappcastprodslate00.azurewebsites.net/`, og:type `company`) | — | 0 (mozilla failed before the same-page fix) | not reached: 1 not met |
| `i18n/hreflang` | shopify, stripe, zsr | visitbratislava (an hreflang code naming two URLs), web.dev (verified: `pt-BR-cn` is no language code), govuk (a switcher to Welsh, no hreflang) | apple (the `/mac/` engine bug), alza and mozilla (alternates that "don't link back": not verified), bratislava (alternates in the sitemap only) | 1 known (apple), from the engine | not reached |
| `i18n/locales-reachable` | alza, shopify, stripe, visitbratislava, web.dev, zsr | mozilla (`/ach/`, `/br/` in hreflang redirect to English) | apple (the engine bug), govuk (is `/cymraeg` the Welsh home?) | 1 known (apple), from the engine | not reached |
| `local-business/locations-schema` | — | — | — | — | not reached: no site in the corpus has the `locations` feature; a corpus of local businesses is needed |

What this shows:
- Measured this way, the musts that changed show 0 false positives of their own. The two left are the engine's: the `/mac/` language and a browser 403 becoming not met.
- The bar's 5 not-met labels are reached only for `sharing/og-image`. Well-run sites meet most Found musts. The corpus needs more small business sites, and a local-business set, to reach 5 not-met labels per must.
- `seo/titles` has an open question (below) before it can be called precise on single-page apps.

## Open questions

1. **Titles on single-page apps.** `seo/titles` reads the HTML as served. Google renders JavaScript, and WCAG 2.4.2 judges the page a visitor sees. Should a title set only by JavaScript (starbucks, mojadm.sk) fail here, or only in `ai-visibility/server-rendered`, which judges served-versus-rendered? The proposal is to read the title from the browser visit and report "no title in the HTML as served" as a note.
2. **A firewall's answers to the checker.** ai-crawlers (when only some crawlers are refused; all refused is an error), server-rendered, indexable, internal-links and og-image now report what a firewall gives the checker, instead of failing it. With the `manual` state (row 3), should those notes become `manual` cells ("check that the firewall lets verified bots in")?
3. **`seo/canonical-self` without a not-met site.** All 26 sites passed. Wrong canonicals are rare on well-run sites; the corpus needs sites with a layout canonical pointing at the home page, which is a classic template bug.
4. **`seo/sitemap` and `seo/canonical-host` as shoulds.** Both moved because Google says neither is required. Does the owner want a "found fast" must anyway, for example a sitemap required above 500 pages, as Google's own threshold suggests?
5. **llms.txt in subpaths.** The spec lets `/docs/llms.txt` cover `/docs/`. Should `llms-txt` look for the most specific file under the asset's base path, or keep to `/llms.txt`?
6. **The FAQ rich result.** Google shows FAQ rich results only for a few sites since 2023. `seo/faq` rests on the markup agreeing with the page, which AI answers read. Keep it in `seo`, or move it to `ai-visibility`?
7. **Changed sources need a person to re-read.** `standards sources` reports these as changed since they were locked. This session read the OpenAI bots page today and found the item still in line, but didn't accept any changed source:
   - `seo`: Google's build-sitemap guide; schema.org BreadcrumbList, Organization and FAQPage; Google's FAQPage guide.
   - `ai-visibility`: OpenAI's bots page.
   - `i18n`: Google's multi-regional sites guide.
   - `local-business`: schema.org specialOpeningHoursSpecification, AutoRental and LocalBusiness; Google Maps URLs.

   Run `standards sources --update --pack <pack>` after reading them.
8. **Google's shared training signal.** Google says it will support a shared machine-readable training-preference signal (`user-agent: __usage_ai-training`) in early 2027. ai-crawlers should read it as a training crawler when it lands.

## Where the work is

- **Branch:** `claude/review-found-96eb94`, with commits scoped `packs`.
- **Checks:** `bun engine/cli/standards.ts validate` passes (112 items), as do `bun test ./packs/seo ./packs/ai-visibility ./packs/sharing ./packs/i18n ./packs/local-business`, `bun run check` and `bun run lint`.
- **The measurement's raw results** are in the session's scratch folder, not in git.
