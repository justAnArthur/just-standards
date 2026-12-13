// 9. Last call: the scan field again. Like the hero's, its input has no name: the script sends the address in the
// scan page's fragment, never a query string.

export function Last() {
  return (
    <section className="last" aria-labelledby="last-title">
      <h2 id="last-title" className="display last-title">
        Check a site.
      </h2>
      <form className="scan" action="/scan" method="get" data-scan-form>
        <label className="sr-only" htmlFor="url-last">
          Website address
        </label>
        <input id="url-last" type="url" inputMode="url" autoComplete="url" placeholder="https://your-site.com" required />
        <button className="btn btn-primary" type="submit">
          Check the site
        </button>
      </form>
      <p className="privacy">Public pages only. Results deleted after 30 days.</p>
    </section>
  )
}
