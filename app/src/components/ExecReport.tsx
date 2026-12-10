import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { FeedItem, Site, Story } from '../lib/types';
import { STAGE_COLOR, STAGE_LABEL, STAGE_ORDER, fmtDate, fmtMW, leadText } from '../lib/util';

export interface ReportData {
  periodLabel: string; // "Week ending Dec 9, 2026"
  rangeNoun: string; // "this week"
  headlines: string[];
  kpis: { label: string; value: string; sub: string }[];
  pipeline: Site[];
  calls: Site[];
  callsLabel: string;
  newSites: Site[];
  active: Site[];
  risks: FeedItem[];
  stories: Story[];
  sourcesLive: number;
  sourcesCatalogued: number;
}

const place = (x: Site) => [x.county ? `${x.county} Co.` : x.city, x.st].filter(Boolean).join(', ') || '—';
const size = (x: Site) => (x.mw === null ? '—' : `${fmtMW(x.mw)}${x.mwm === 'gensets' || x.mwm === 'sqft' ? ' est.' : ''}`);

/** A print-ready executive brief. Shown as a preview; "Save as PDF" uses the browser's print dialog. */
export function ExecReport({ data, onClose }: { data: ReportData; onClose: () => void }) {
  useEffect(() => {
    document.body.classList.add('report-open');
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('report-open');
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const byStage = STAGE_ORDER.filter((st) => st !== 'live').map((st) => {
    const rows = data.pipeline.filter((x) => x.ds === st);
    return { st, n: rows.length, mw: rows.reduce((a, x) => a + (x.mw ?? 0), 0) };
  });
  const maxStage = Math.max(1, ...byStage.map((x) => x.n));
  const states = new Map<string, { n: number; mw: number }>();
  for (const x of data.pipeline) {
    if (!x.st) continue;
    const g = states.get(x.st) ?? { n: 0, mw: 0 };
    g.n++;
    g.mw += x.mw ?? 0;
    states.set(x.st, g);
  }
  const topStates = [...states.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8);

  return createPortal(
    <div className="report-overlay" role="dialog" aria-label="Executive report preview">
      <div className="report-bar">
        <span>Executive report preview</span>
        <div className="row">
          <button className="btn primary" onClick={() => window.print()}>
            Save as PDF
          </button>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <p className="report-hint">“Save as PDF” opens the print dialog. Choose “Save as PDF” as the destination.</p>

      <article className="report">
        <header className="report-head">
          <div>
            <div className="report-brand">Signal</div>
            <h1>Data center build-out: executive brief</h1>
            <div className="report-period">{data.periodLabel}</div>
          </div>
          <div className="report-tag">
            Built from {data.sourcesLive} live public-record feeds
            <br />
            Independent project, not affiliated with any organisation named
          </div>
        </header>

        <section className="report-sec">
          <h2>The headline</h2>
          <ul className="report-bullets">
            {data.headlines.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </section>

        <section className="report-kpis">
          {data.kpis.map((k) => (
            <div key={k.label} className="report-kpi">
              <div className="k-label">{k.label}</div>
              <div className="k-value">{k.value}</div>
              <div className="k-sub">{k.sub}</div>
            </div>
          ))}
        </section>

        <section className="report-sec report-two">
          <div>
            <h2>Pipeline by stage</h2>
            <table className="report-table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num">Sites</th>
                  <th></th>
                  <th className="num">Capacity</th>
                </tr>
              </thead>
              <tbody>
                {byStage.map((x) => (
                  <tr key={x.st}>
                    <td>
                      <i className="sw" style={{ background: STAGE_COLOR[x.st] }} />
                      {STAGE_LABEL[x.st]}
                    </td>
                    <td className="num">{x.n.toLocaleString('en-US')}</td>
                    <td className="barcell">
                      <span style={{ width: `${(100 * x.n) / maxStage}%`, background: STAGE_COLOR[x.st] }} />
                    </td>
                    <td className="num">{x.mw ? fmtMW(x.mw) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="report-note">Capacity adds stated, announced and estimated megawatts. Announced figures are company targets, not filings.</p>
          </div>
          <div>
            <h2>Where the pipeline is</h2>
            <table className="report-table">
              <thead>
                <tr>
                  <th>State</th>
                  <th className="num">Sites</th>
                  <th className="num">Capacity</th>
                </tr>
              </thead>
              <tbody>
                {topStates.map(([st, g]) => (
                  <tr key={st}>
                    <td>{st}</td>
                    <td className="num">{g.n.toLocaleString('en-US')}</td>
                    <td className="num">{g.mw ? fmtMW(g.mw) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="report-sec">
          <h2>Who to call first</h2>
          <p className="report-note">{data.callsLabel}. Ranked by fit score.</p>
          <table className="report-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Site</th>
                <th>Location</th>
                <th>Stage</th>
                <th className="num">Size</th>
                <th>Owner</th>
                <th>Suggested move</th>
              </tr>
            </thead>
            <tbody>
              {data.calls.map((x, i) => (
                <tr key={x.id}>
                  <td>{i + 1}</td>
                  <td className="strong">{x.name}</td>
                  <td>{place(x)}</td>
                  <td>{STAGE_LABEL[x.ds]}</td>
                  <td className="num">{size(x)}</td>
                  <td>{x.owner ?? '—'}</td>
                  <td>{x.play}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="report-sec report-two">
          <div>
            <h2>New sites {data.rangeNoun}</h2>
            {data.newSites.length ? (
              <table className="report-table">
                <tbody>
                  {data.newSites.slice(0, 8).map((x) => (
                    <tr key={x.id}>
                      <td className="strong">{x.name}</td>
                      <td>{place(x)}</td>
                      <td className="num">{size(x)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="report-note">No site had its first record {data.rangeNoun}.</p>
            )}
            {data.newSites.length > 8 && <p className="report-note">And {data.newSites.length - 8} more.</p>}
          </div>
          <div>
            <h2>New filings on known sites</h2>
            {data.active.length ? (
              <table className="report-table">
                <tbody>
                  {data.active.slice(0, 8).map((x) => (
                    <tr key={x.id}>
                      <td className="strong">{x.name}</td>
                      <td>{place(x)}</td>
                      <td>{fmtDate(x.last)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="report-note">No known site had a new record {data.rangeNoun}.</p>
            )}
            {data.active.length > 8 && <p className="report-note">And {data.active.length - 8} more.</p>}
          </div>
        </section>

        {data.risks.length > 0 && (
          <section className="report-sec">
            <h2>Risks to watch</h2>
            <ul className="report-bullets small">
              {data.risks.slice(0, 6).map((r) => (
                <li key={r.id}>
                  <span className="muted">{fmtDate(r.date)}</span> {r.title}
                </li>
              ))}
            </ul>
          </section>
        )}

        {data.stories.length > 0 && (
          <section className="report-sec">
            <h2>Evidence that the public record leads the press</h2>
            <table className="report-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Project</th>
                  <th>Public record</th>
                  <th>First coverage found</th>
                </tr>
              </thead>
              <tbody>
                {data.stories.map((st) => (
                  <tr key={st.title}>
                    <td className="strong good">{leadText(st.lead_days)}</td>
                    <td>{st.place}</td>
                    <td>
                      {fmtDate(st.early.date)}, {st.early.source}
                    </td>
                    <td>
                      {fmtDate(st.public.date)}, {st.public.source}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="report-note">Each example was checked by hand against both documents.</p>
          </section>
        )}

        <footer className="report-foot">
          <b>How to read this.</b> Every site comes from free public records ({data.sourcesLive} live feeds, {data.sourcesCatalogued} sources catalogued). Estimates are labelled “est.”. “No press matched” means no coverage was matched, not that none exists. Only organisations are named; no personal contact data is held.
        </footer>
      </article>
    </div>,
    document.body,
  );
}
