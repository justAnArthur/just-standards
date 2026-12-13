// 6. Why evidence: what other tools do well and where we differ. The claims come from offer/positioning.md
// (2026-12-12) and are to be verified before publishing (DESIGN.md §12).

const ROWS: [tool: string, well: string, differ: string, better: string][] = [
  [
    'Oh Dear',
    'Uptime, SSL, links and Lighthouse, with branded reports that agencies like.',
    'We add search, EU law, accessibility, security headers and AI agents, a standard that changes monthly, and fixes.',
    'A studio only wants uptime and broken links, at the lowest price.',
  ],
  [
    'Little Warden',
    'Quiet, plain-English alerts when SEO tags and DNS change, and deploy checks.',
    'We add EU law, accessibility and AI agents, fixes, and a standard you can show a client.',
    'An SEO-led agency is watching tags and redirects.',
  ],
  [
    'Insites',
    'White-label prospect audits with accessibility and consent, a lead widget and a CRM.',
    'We add security and agent readiness, keep watching after the sale, fix what we find, and are priced for a studio.',
    'A marketing agency sells SEO and ads rather than building sites.',
  ],
  [
    'iubenda, Termly, Cookiebot',
    'Cookie banners and policies kept current with the law.',
    'We check that the banner, the policy and the trackers the site really runs agree, and we check the rest of the site. We don’t host a banner.',
    'Always keep them. We check around them; we don’t replace them.',
  ],
  [
    'accessiBe, UserWay',
    'Adds a widget with one script tag.',
    'We find the issues in the code and fix them. An overlay doesn’t fix the code, as the FTC order against accessiBe notes.',
    'Not as evidence. It fits a buyer who wants only a widget.',
  ],
  [
    'Checkly, Calibre, Lighthouse CI',
    'Reliability and speed checks on previews, and Checkly can block a deploy.',
    'We check every area on the preview, and open fix PRs.',
    'A team only cares about uptime flows or speed.',
  ],
  [
    'Vercel Deployment Checks and Vercel Agent',
    'A native gate on Vercel, and an agent that reviews the diff and drafts fixes.',
    'We check the deployed preview, not the diff, on any host, including law and agent readiness. We plug into Deployment Checks rather than compete with it.',
    'A team wants only diff review inside Vercel.',
  ],
  [
    'A freelancer or agency audit',
    'Judgement, design and content.',
    'We are continuous and monthly, at a fraction of the cost. The auditor can use us.',
    'You need a redesign or a one-off expert opinion.',
  ],
]

export function Evidence() {
  return (
    <section className="section" id="evidence" aria-labelledby="evidence-title" data-reveal>
      <span className="eyebrow">
        <i />
        Why evidence
      </span>
      <h2 id="evidence-title" className="section-title">
        Not a score.
        <br />
        Not a badge.
      </h2>
      <p className="section-lede">Good tools already do part of this. Here is what each does well, where we add to it, and when it is the better choice.</p>
      <div className="panel panel-wide ev-panel" role="region" aria-label="Comparison with other tools">
        <table className="ev-table">
          <caption className="sr-only">What other tools do well, where just-standards differs, and when each is the better choice</caption>
          <thead>
            <tr>
              <th scope="col">Instead of</th>
              <th scope="col">What it does well</th>
              <th scope="col">Where we differ</th>
              <th scope="col">It&apos;s the better choice when</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([tool, well, differ, better]) => (
              <tr key={tool}>
                <th scope="row">{tool}</th>
                <td data-label="What it does well">{well}</td>
                <td data-label="Where we differ">{differ}</td>
                <td data-label="It’s the better choice when" className="ev-better">
                  {better}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="after-panel muted">
        Keep the tools you use. We run Lighthouse and axe inside our checks, and check what they don’t. You get dated evidence against cited sources, never a
        badge.
      </p>
    </section>
  )
}
