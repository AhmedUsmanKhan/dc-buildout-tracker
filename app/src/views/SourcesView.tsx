import { useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { WEIGHT_LABEL, ago } from '../lib/util';
import { Src, Stat } from '../components/bits';

const CAT_LABEL: Record<string, string> = {
  power_grid: 'Power & grid',
  air_permit: 'Air permits',
  facility_registry: 'Facility registries',
  stormwater: 'Stormwater',
  aviation: 'Aviation (FAA)',
  water: 'Water',
  tanks: 'Fuel tanks',
  other_permit: 'Other permits',
  agenda: 'Council agendas',
  building_permit: 'Building permits',
  land_application: 'Land-use applications',
  parcel: 'Parcels',
  incentive: 'Incentives',
  registry: 'Business registries',
  econ_dev: 'Economic development',
  project_registration: 'Project registrations',
  seed_dataset: 'Location datasets',
  news: 'News',
  press_release: 'Press releases',
  corporate_filing: 'Corporate filings',
  jobs: 'Hiring',
  stakeholder: 'Stakeholder pages',
  social: 'Social',
  imagery_basemap: 'Imagery & basemaps',
  geocoding: 'Geocoding',
  boundary: 'Boundaries',
  env_review: 'Environmental review',
  siting: 'Siting boards',
  puc_docket: 'Utility commission dockets',
  utility_disclosure: 'Utility disclosures',
  gov_inventory: 'Government inventories',
  risk_policy: 'Risk & policy',
  unconventional: 'Unconventional signals',
  satellite: 'Satellite',
  corporate_registry: 'Corporate registries',
  finance: 'Bonds & finance',
  infrastructure: 'Internet infrastructure',
  federal_review: 'Federal review',
  other: 'Other',
};

// One plain line saying what kind of source a catalogue entry is: who runs it and how it is published.
const WHO: Record<string, string> = {
  primary_gov: 'Government agency',
  iso_rto: 'Grid operator',
  utility: 'Utility',
  national_lab: 'National laboratory',
  research_org: 'Research organisation',
  open_community: 'Volunteer community project',
  company: 'Company',
  trade_press: 'Trade publication',
  local_press: 'Local news outlet',
  industry_body: 'Industry body',
  commercial_free_tier: 'Commercial service, free tier',
};
const HOW: Record<string, string> = {
  arcgis_rest: 'map layer (GIS)',
  api_json: 'public API',
  socrata: 'open-data portal',
  html: 'web page',
  rss: 'news feed (RSS)',
  pdf: 'PDF documents',
  csv: 'downloadable table (CSV)',
  xlsx: 'spreadsheet (Excel)',
  gpkg: 'downloadable map file',
  tiles: 'map imagery',
  stac: 'satellite image catalogue',
  sparql: 'query service',
  python_lib: 'code library',
};
const kindOf = (trust: string | null, access: string | null) => [WHO[trust ?? ''], HOW[access ?? '']].filter(Boolean).join(' · ');

export function SourcesView() {
  const s = useStore();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [onlyVerified, setOnlyVerified] = useState(false);
  const [limit, setLimit] = useState(60);
  const [log, setLog] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const es = useRef<EventSource | null>(null);

  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of s.registry) m.set(r.category, (m.get(r.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [s.registry]);

  const rows = useMemo(() => {
    const needle = q.toLowerCase();
    return s.registry
      .filter((r) => (!cat || r.category === cat) && (!onlyVerified || r.verified) && (!needle || `${r.name} ${r.publisher ?? ''} ${r.signal ?? ''} ${r.geography ?? ''} ${r.state ?? ''}`.toLowerCase().includes(needle)))
      .sort((a, b) => Number(b.verified) - Number(a.verified) || (a.tier ?? 'P9').localeCompare(b.tier ?? 'P9') || a.name.localeCompare(b.name));
  }, [s.registry, q, cat, onlyVerified]);

  const refresh = () => {
    if (running) return;
    setRunning(true);
    setLog(['Starting refresh…']);
    const src = new EventSource('/api/refresh');
    es.current = src;
    src.onmessage = (e) => {
      const ev = JSON.parse(e.data);
      if (ev.kind === 'log') setLog((l) => [...l.slice(-200), ev.msg]);
      if (ev.kind === 'start') setLog((l) => [...l.slice(-200), `… ${ev.id}`]);
      if (ev.kind === 'connector') setLog((l) => [...l.slice(-200), `${ev.ok ? '✓' : '✗'} ${ev.id}: ${ev.ok ? `${ev.signals} signals` : ev.error} (${(ev.ms / 1000).toFixed(1)}s)`]);
      if (ev.kind === 'done' || ev.kind === 'error') {
        setLog((l) => [...l, ev.kind === 'done' ? `Done: ${ev.sites} sites from ${ev.signals} signals.` : `Failed: ${ev.msg}`]);
        src.close();
        setRunning(false);
        s.reload();
      }
    };
    src.onerror = () => {
      src.close();
      setRunning(false);
      setLog((l) => [...l, 'Connection to the refresh service closed.']);
      s.reload();
    };
  };

  const c = s.meta?.counts;
  const m = s.meta?.method;
  const okCount = s.connectors.filter((x) => x.ok).length;

  return (
    <div className="page sources">
      <div className="page-head">
        <div>
          <h1>Sources and freshness</h1>
          <p className="lede">Everything on the map comes from free public sources. This page shows which feeds are wired in, when each last ran, and the wider catalogue of sources researched.</p>
        </div>
        <div className="row">
          {s.canRefresh ? (
            <button className="btn primary" onClick={refresh} disabled={running}>
              {running ? 'Refreshing…' : 'Refresh now'}
            </button>
          ) : (
            <span className="note">Refresh runs from the command line: npm run refresh</span>
          )}
        </div>
      </div>

      <div className="stats">
        <Stat label="Live connectors" value={`${okCount} of ${s.connectors.length}`} sub="ran cleanly on the last refresh" />
        <Stat label="Signals held" value={(c?.signals ?? 0).toLocaleString('en-US')} sub={`resolved into ${(c?.sites ?? 0).toLocaleString('en-US')} sites`} />
        <Stat label="Sources catalogued" value={(c?.sources_catalogued ?? 0).toLocaleString('en-US')} sub={`${c?.sources_verified ?? 0} fetched and verified`} />
        <Stat label="States with sites" value={c?.states ?? 0} />
        <Stat label="Last refresh" value={ago(s.meta?.generated_at)} sub={s.meta ? new Date(s.meta.generated_at).toLocaleString() : ''} />
      </div>

      {log.length > 0 && (
        <pre className="code log" aria-live="polite">
          {log.join('\n')}
        </pre>
      )}

      <section>
        <h2>Live connectors</h2>
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>Status</th>
                <th>Source</th>
                <th>What it tells us</th>
                <th>Coverage</th>
                <th>Checked</th>
                <th className="num">Signals</th>
                <th>Last run</th>
              </tr>
            </thead>
            <tbody>
              {[...s.connectors]
                .sort((a, b) => Number(a.ok) - Number(b.ok) || b.signals_in_build - a.signals_in_build)
                .map((x) => (
                  <tr key={x.id} className="static">
                    <td className="nowrap">
                      <span className={x.ok ? 'status ok' : 'status bad'}>{x.ok ? '● Working' : '▲ Failing'}</span>
                    </td>
                    <td className="name">
                      {x.name} <Src url={x.url}>site</Src>
                      {/non-?commercial|BY-NC/i.test(x.license ?? '') && <span className="mini risk" title="This source may be used for research and prototypes only. It needs a licence or removal before commercial use.">non-commercial</span>}
                      <div className="muted small">{x.publisher}</div>
                      {x.kind && <div className="kind">{x.kind}</div>}
                    </td>
                    <td>
                      {x.what}
                      {!x.ok && x.error && <div className="err">Last error: {x.error}. Showing the last good data.</div>}
                      {x.license && <div className="muted small">{x.license}</div>}
                    </td>
                    <td>{x.geography}</td>
                    <td>{x.cadence}</td>
                    <td className="num">{x.signals_in_build.toLocaleString('en-US')}</td>
                    <td className="nowrap">{ago(x.last_run)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {!s.connectors.length && <div className="empty">No connector has run yet.</div>}
        </div>
      </section>

      {m && (
        <section className="card method">
          <h2>How values are derived</h2>
          <div className="method-grid">
            <div>
              <h3>Stage</h3>
              <ul>
                {s.meta!.stages.map((st) => (
                  <li key={st.id}>
                    <b>{st.label}</b> ({st.code}): {st.desc}
                  </li>
                ))}
              </ul>
              <p className="note">A site takes the most advanced stage shown by its recent records. If the last filing is older than about {m.enrich.live_after_months.S3} months, the site is assumed built and marked “assumed”.</p>
            </div>
            <div>
              <h3>Size (MW)</h3>
              <ul>
                <li>
                  <b>Stated</b>: the number appears in a filing or source document.
                </li>
                <li>
                  <b>Estimated from generators</b>: generator count × rating × {m.enrich.genset_to_facility} (allowing for redundancy). If a permit gives no rating, {m.enrich.genset_default_kw.toLocaleString('en-US')} kW is assumed and confidence is low.
                </li>
                <li>
                  <b>Estimated from building area</b>: gross square feet × {m.enrich.watts_per_gross_sqft} W.
                </li>
              </ul>
              <p className="note">Estimates are always tagged “est.” and drawn as hollow bubbles on the map.</p>
            </div>
            <div>
              <h3>Matching records to sites</h3>
              <ul>
                <li>Records naming the same parent organisation merge within {m.resolve.same_org_m} m.</li>
                <li>A record with no recognised organisation joins the nearest site within {m.resolve.unknown_org_m} m.</li>
                <li>Different named organisations merge only within {m.resolve.diff_org_m} m.</li>
                <li>Records with only a county are matched by organisation and county, or shown at the county centre and marked approximate.</li>
              </ul>
            </div>
            <div>
              <h3>Cadence fit score</h3>
              <ul>
                {Object.entries(m.enrich.fit_weights as Record<string, number>).map(([k, v]) => (
                  <li key={k}>
                    {WEIGHT_LABEL[k]}: default weight {v}
                  </li>
                ))}
              </ul>
              <p className="note">Weights are editable on the Call list page. No deal values are estimated anywhere.</p>
            </div>
          </div>
        </section>
      )}

      <section>
        <h2>Source catalogue</h2>
        <p className="note">Every free source researched for this tracker, including those not wired in yet. “Verified” means the endpoint was fetched and returned real data.</p>
        <div className="filters bar">
          <div className="f-group grow">
            <input className="input" type="search" placeholder="Search sources…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sources" />
          </div>
          <div className="f-group">
            <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {cats.map(([k, n]) => (
                <option key={k} value={k}>
                  {CAT_LABEL[k] ?? k} ({n})
                </option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={onlyVerified} onChange={(e) => setOnlyVerified(e.target.checked)} /> Verified only
          </label>
          <span className="muted">{rows.length} sources</span>
        </div>
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>Source</th>
                <th>Category</th>
                <th>Coverage</th>
                <th>What it reveals</th>
                <th>Access</th>
                <th>Verified</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((r) => (
                <tr key={r.file + r.id} className="static">
                  <td className="name">
                    {r.name} <Src url={r.url}>open</Src>
                    <div className="muted small">{r.publisher}</div>
                    {kindOf(r.trust, r.access) && <div className="kind">{kindOf(r.trust, r.access)}</div>}
                  </td>
                  <td>{CAT_LABEL[r.category] ?? r.category}</td>
                  <td>{r.state ?? r.geography ?? '—'}</td>
                  <td>
                    {r.signal}
                    {r.novelty && <div className="muted small">Why it is unusual: {r.novelty}</div>}
                    {r.license && <div className="muted small">Terms: {r.license}</div>}
                  </td>
                  <td className="nowrap">
                    {r.access ?? '—'}
                    {r.auth && r.auth !== 'none' ? ` · ${r.auth.replace('_', ' ')}` : ''}
                  </td>
                  <td className="nowrap">{r.verified ? <span className="status ok" title={r.note ?? ''}>✓ Verified</span> : <span className="muted">Catalogued</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <div className="more">
              <button className="btn" onClick={() => setLimit(limit + 150)}>
                Show more ({rows.length - limit} left)
              </button>
            </div>
          )}
          {!rows.length && <div className="empty">No sources match.</div>}
        </div>
      </section>
    </div>
  );
}
