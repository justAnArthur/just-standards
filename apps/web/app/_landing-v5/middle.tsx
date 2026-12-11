// The section only one audience's page has, built from that audience's own work: one sheet across many clients,
// a demo against a launch, an agent's pull request, or the rules in plain words. Standard titles and sources come
// from the catalog; clients, states and the pull request are samples, and the section says so.
import type { Line, Middle as MiddleData } from './audiences.ts'
import { contents, standard } from './catalog.ts'
import { Cell } from './cell.tsx'
import { CodeText } from './code-text.tsx'

const STATE_WORD: Record<Line['state'], string> = { pass: 'Passes', fail: 'Needs fixing', waived: 'Waived', 'pr-open': 'Fix ready for review' }

/** A standard as a line: the app's cell, its title, and, when it fails, the proofreader's wavy underline. */
function StandardLine({ line }: { line: Line }) {
  const { title } = standard(line.item)
  return (
    <li data-state={line.state}>
      <Cell state={line.state} size="small" />
      <span className="lv-line-title">
        {line.plain ?? <CodeText text={title} />}
        {line.plain && (
          <span className="lv-line-standard">
            <CodeText text={title} />
          </span>
        )}
      </span>
      <span className="lv-sr">{STATE_WORD[line.state]}</span>
    </li>
  )
}

export function Middle({ data }: { data: MiddleData }) {
  return (
    <section className={`lv-middle lv-middle-${data.kind}`} aria-labelledby="middle-title">
      <div className="lv-middle-head">
        <h2 id="middle-title">{data.title}</h2>
        <p>{data.lead}</p>
      </div>
      {data.kind === 'clients' && <Clients data={data} />}
      {data.kind === 'launch' && (
        <div className="lv-launch">
          <table>
            <thead>
              <tr>
                <th scope="col">What the demo shows</th>
                <th scope="col">What launch needs</th>
              </tr>
            </thead>
            <tbody>
              {data.pairs.map(pair => (
                <tr key={pair.launch.item} data-state={pair.launch.state}>
                  <td>{pair.demo}</td>
                  <td>
                    <ul className="lv-lines">
                      <StandardLine line={pair.launch} />
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="lv-sample-note">A sample app’s results. The titles on the right are real standards from the packs.</p>
        </div>
      )}
      {data.kind === 'pull' && (
        <figure className="lv-pull">
          <figcaption>{data.pull}</figcaption>
          <div className="lv-pull-groups">
            <div>
              <h3>On the branch</h3>
              <ul className="lv-lines">
                {data.code.map(line => (
                  <StandardLine key={line.item} line={line} />
                ))}
              </ul>
            </div>
            <div>
              <h3>On the site it ships to</h3>
              <ul className="lv-lines">
                {data.site.map(line => (
                  <StandardLine key={line.item} line={line} />
                ))}
              </ul>
            </div>
          </div>
          <p className="lv-sample-note">A sample pull request. Every line is a real standard.</p>
        </figure>
      )}
      {data.kind === 'plain' && (
        <ul className="lv-plain">
          {data.lines.map(line => {
            const { title, source } = standard(line.item)
            return (
              <li key={line.item} data-state={line.fails ? 'fail' : undefined}>
                <p className="lv-plain-words">
                  {line.plain}
                  {line.fails && <span className="lv-plain-mark">{line.fails}</span>}
                </p>
                <p className="lv-plain-standard">
                  {title}
                  {source && <span>Written from: {source}</span>}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** Many clients as rows of the app's cells, one per pack, and one client's sheet opened beside them. */
function Clients({ data }: { data: Extract<MiddleData, { kind: 'clients' }> }) {
  const titles = contents(data.packs).filter(line => line.first)
  return (
    <div className="lv-clients">
      <figure className="lv-clients-grid">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="lv-sr">Client</span>
              </th>
              {titles.map(pack => (
                <th key={pack.id} scope="col">
                  {pack.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.clients.map(client => (
              <tr key={client.name} data-open={client.name === data.sheet.client || undefined}>
                <th scope="row">{client.name}</th>
                {client.states.map((state, index) => (
                  <td key={titles[index]?.id ?? index}>
                    <Cell state={state} size="small" />
                    <span className="lv-sr">{STATE_WORD[state]}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <figcaption>Sample clients, one cell per pack: its worst standard.</figcaption>
      </figure>
      <figure className="lv-clients-list">
        <ul>
          {data.clients.map(client => {
            const open = client.states.flatMap((state, index) => (state === 'pass' ? [] : [{ state, pack: titles[index]?.title ?? '' }]))
            return (
              <li key={client.name}>
                <b>{client.name}</b>
                <span>
                  {open.map(entry => (
                    <span key={entry.pack}>
                      <Cell state={entry.state} size="small" /> {entry.pack}
                      <span className="lv-sr"> {STATE_WORD[entry.state]}</span>
                    </span>
                  ))}
                </span>
              </li>
            )
          })}
        </ul>
        <figcaption>Sample clients and the packs that need them.</figcaption>
      </figure>
      <article className="lv-sheet" aria-label={`${data.sheet.client}, opened`}>
        <h3>{data.sheet.client}</h3>
        <p className="lv-sheet-sub">What the site is held to, and where it stands</p>
        <ul className="lv-lines">
          {data.sheet.lines.map(line => (
            <StandardLine key={line.item} line={line} />
          ))}
        </ul>
        <p className="lv-sheet-foot">Every standard is a plain page in the open: why it matters, how it’s checked, the sources it cites.</p>
      </article>
    </div>
  )
}
