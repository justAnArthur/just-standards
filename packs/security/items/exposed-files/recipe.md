## Done when
The check passes on the PR's preview and on production, and none of the probed paths is served as the real file: the git folder (`/.git/HEAD`, `config`, `index`, `logs/HEAD`) and other version control (`/.svn/entries`, `/.hg/hgrc`), `/.env` and its copies (`.env.local`, `.env.production`, `.env.bak`, `.env.old`, `.env~`…), `/.DS_Store`, `wp-config` backups, `/server-status`, `/phpinfo.php`, `/.vscode/settings.json`, `/.npmrc`, `/.htpasswd`, `/docker-compose.yml`, cloud credentials and SSH keys, SQL dumps and backup archives (`backup.zip`, `<host>.zip`, `<host>.sql`…). Each answers 404 (or 410), a plain 401 or 403, or the site's own 404 page. A 403 counts only while the host still answers a path that doesn't exist: one that refuses everything, or answers with a challenge, couldn't be measured.

## Make what is missing
- **Find why the file is public.** Usually the whole repo (or the project root) is the web root: a static host pointed at `.` instead of the build output, a Docker image that copies the repo into the server's document root, or `public/` holding a copied `.env` or a backup.
- **Remove the file from what is published,** not only from the response: publish only the build output (`out/`, `dist/`, `.next` through the framework's server), and add the paths to `.dockerignore` and the host's ignore list.
- **Then block the paths as a second line,** in the proxy or the app: dotfiles (`/\.(?!well-known)`) and backup suffixes (`.bak`, `~`, `.old`, `.sql`, `.zip`, `.tar.gz`) answer 404.
- **Any secret that was served is burnt.** List each one (by variable name, never by value) in the PR so it gets rotated.

## Stacks
- **Next.js:** only `public/` is served as files; check nothing secret or backed-up sits in `public/`. A block in `middleware.ts` (`matcher` on `/((?!_next|\.well-known).*)`, 404 for paths starting with `/.`) covers a misconfigured proxy too.
- **Payload + Next:** the same; uploads directories must not be the repo root.
- **Astro / static:** publish `dist/` only. On nginx: `location ~ /\.(?!well-known) { deny all; }` (or `return 404;`) and turn off `server-status` (`mod_status`) or restrict it to localhost.
- **Docker / Dokploy:** `.dockerignore` lists `.git`, `.env*`, `*.sql`, `*.zip`, `.vscode`; the runtime image copies only the build output.

## Hand off only when
- A served secret has to be rotated in a provider account the worker can't reach: name the variable and the provider.
- The web server or proxy config lives outside the repo, on a host the worker has no access to: give the exact rule.

## Owning layer
- **site:** what is published (`public/`, the build output) and the app's middleware block.
- **infra:** the Docker image, the static host's root, the proxy (`.dockerignore`, nginx rules, Dokploy config) when they are in the repo; otherwise a hand-off with the exact rule.
- **person:** rotating any secret that was served.
- Don't touch page code or CMS content.

## Forbidden shortcuts
- Blocking only the probed names (`/.env`, `/.git/HEAD`) while copies (`.env.bak`, `.git/index`) or other backups stay served.
- Answering 200 with an empty body, or a "forbidden" page, for these paths instead of 404 or 403.
- Blocking by user agent or by the checker's request pattern.
- Deleting the file from git history as the fix, while the deployment still serves it or the secret isn't rotated.

## Don't
- Don't delete the file from the repo's history as the fix; stop publishing it, then rotate what it held.
