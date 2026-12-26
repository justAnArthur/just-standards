# The checker

You are probably here because this page's address was in a request your server logged.

[just-standards](README.md) is an open-source checker of websites against a set of standards. Anyone can run it, so this page can't say who visited you: the requests carry the name the runner gave the checker, and where the runner gave none, the default one, which leads here.

## What it reads

- Public pages: the home page and a sample of up to 20 pages, from the sitemap and from the site's own links, and the pages and files those link to.
- `robots.txt`, the sitemaps, response headers, and files a site publishes about itself (such as `/.well-known/security.txt`).
- The home page in a headless browser, where it may press the buttons of a consent banner.
- A few addresses that should not answer, to see that they don't: a page that doesn't exist, and files such as `/.git` or `.env`.

## The journey

A scan asked for one (`--journey`) then has a model walk the site toward a single task, such as finding a price, twice, in a headless browser. It opens links and
presses buttons as a visitor would, and only reads: only `GET` and `HEAD` requests are sent, no form is submitted, no background script (a web worker) or live connection is started, nothing is signed in to, and a `Disallow`
rule of `robots.txt` is kept; where that file answers a server error or nothing, no page is walked. It carries the checker's name, as every other request here does.

## How fast

At most two requests at a time to one site, with a short pause between their starts. A `429` is waited for, as long as `Retry-After` asks and the run has time for. A firewall's marked challenge is asked once more. A sampled page that answered a plain `403`, a server error or nothing may be asked once more. Other refusals are final. A site that refuses the checker is reported as not measured, not as failing, except by the one check of whether automated readers get in.

## Its name in your logs

A plain request sends the name alone as its `User-Agent`:

```text
just-standards (+https://github.com/justAnArthur/just-standards/blob/main/CHECKER.md)
```

The browser sends Chrome's name with this one after it. Some checks ask for a page as a search or AI crawler, or as a phone, to see what such a visitor gets: those requests carry that user agent with the checker's name after it, so they are never passed off as the crawler's own. To let the checker in, or to keep it out, match the name in `User-Agent`.

Whoever runs scans for others sets their own name with `STANDARDS_CHECKER`, for example `STANDARDS_CHECKER="Example/1.0 (+https://example.com/checker)"`.

## robots.txt

Today a `Disallow` rule is read to judge the site's own sitemap and what it tells crawlers. It does not leave pages out of what the checker reads, but the journey above keeps it.
