import { useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import type { Site } from '../lib/types';
import { STAGE_LABEL, STAGE_ORDER, downloadText, fmtDate, leadText } from '../lib/util';
import { Filters } from '../components/Filters';
import { MW, StageChip } from '../components/bits';

type Col = { id: string; label: string; get: (s: Site) => string | number | null; num?: boolean; title?: string };

const COLS: Col[] = [
  { id: 'name', label: 'Site', get: (s) => s.name },
  { id: 'st', label: 'State', get: (s) => s.st },
  { id: 'county', label: 'County', get: (s) => s.county },
  { id: 'ds', label: 'Stage', get: (s) => STAGE_ORDER.indexOf(s.ds) },
  { id: 'mw', label: 'Size', get: (s) => s.mw, num: true, title: 'MW. “est.” marks values estimated from generator permits or building area.' },
  { id: 'owner', label: 'Owner', get: (s) => s.owner },
  { id: 'design', label: 'Design team', get: (s) => s.design.join(', ') || null },
  { id: 'gc', label: 'Contractor', get: (s) => s.gc.join(', ') || null },
  { id: 'first', label: 'First signal', get: (s) => s.first },
  { id: 'last', label: 'Last signal', get: (s) => s.last },
  { id: 'lead', label: 'Lead time', get: (s) => s.lead, num: true, title: 'Days between the first official filing and the first press coverage we matched.' },
  { id: 'nsig', label: 'Signals', get: (s) => s.nsig, num: true },
  { id: 'score', label: 'Fit', get: (s) => s.score, num: true, title: 'Cadence fit score, 0 to 100.' },
];

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.join('; ') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function TrackerView() {
  const s = useStore();
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 }>({ id: 'score', dir: -1 });
  const [limit, setLimit] = useState(200);

  const rows = useMemo(() => {
    const col = COLS.find((c) => c.id === sort.id)!;
    return [...s.visible].sort((a, b) => {
      const x = col.get(a);
      const y = col.get(b);
      if (x === null || x === undefined || x === '') return 1;
      if (y === null || y === undefined || y === '') return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
  }, [s.visible, sort]);

  const exportCsv = () => {
    const head = ['id', 'site', 'state', 'county', 'city', 'stage', 'mw', 'mw_method', 'owner', 'tenant', 'design_team', 'contractor', 'first_signal', 'first_official_filing', 'first_press', 'lead_time_days', 'last_signal', 'signals', 'sources', 'confidence', 'cadence_ties', 'fit_score', 'play', 'lat', 'lon'];
    const lines = [head.join(',')];
    for (const r of rows) lines.push([r.id, r.name, r.st, r.county, r.city, STAGE_LABEL[r.ds], r.mw, r.mwm, r.owner, r.tenant, r.design, r.gc, r.first, r.first_off, r.announce, r.lead, r.last, r.nsig, r.srcs, r.conf, r.partner, r.score, r.play, r.lat, r.lon].map(csvCell).join(','));
    downloadText(`signal-tracker-${s.meta?.today ?? ''}.csv`, lines.join('\n'), 'text/csv');
  };

  return (
    <div className="page tracker">
      <div className="page-head">
        <div>
          <h1>Tracker</h1>
          <p className="lede">One row per site, rebuilt on every refresh. Sort any column, filter, and export what you see.</p>
        </div>
        <div className="row">
          <span className="muted">{rows.length.toLocaleString('en-US')} sites</span>
          <button className="btn primary" onClick={exportCsv}>
            Export CSV
          </button>
        </div>
      </div>
      <Filters layout="bar" />
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th title="Tick up to three sites to compare them side by side">Compare</th>
              {COLS.map((c) => (
                <th key={c.id} className={c.num ? 'num' : ''} title={c.title} aria-sort={sort.id === c.id ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button onClick={() => setSort({ id: c.id, dir: sort.id === c.id ? (sort.dir === 1 ? -1 : 1) : c.num || c.id === 'first' || c.id === 'last' ? -1 : 1 })}>
                    {c.label}
                    <span className="sort">{sort.id === c.id ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((r) => (
              <tr key={r.id} className={s.siteId === r.id ? 'sel' : ''} onClick={() => s.openSite(r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && s.openSite(r.id)}>
                <td className="pick" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" checked={s.compare.includes(r.id)} onChange={() => s.toggleCompare(r.id)} aria-label={`Compare ${r.name}`} />
                </td>
                <td className="name">
                  {r.new7 && <span className="newdot" title="New signal this week" />}
                  {r.name}
                  {r.unann && <span className="mini ahead" title="Official filing found, no press coverage matched">ahead of press</span>}
                  {r.partner.length > 0 && <span className="mini tie" title={r.partner.join(', ')}>{r.tk === 'indirect' ? 'NVIDIA ecosystem' : 'Cadence tie'}</span>}
                </td>
                <td>{r.st ?? '—'}</td>
                <td>{r.county ?? '—'}</td>
                <td>
                  <StageChip ds={r.ds} inferred={r.inferred} />
                </td>
                <td className="num">
                  <MW site={r} />
                </td>
                <td>{r.owner ?? <span className="muted">Not named</span>}</td>
                <td>{r.design.length ? r.design.join(', ') : <span className="muted">Not on record</span>}</td>
                <td>{r.gc.length ? r.gc.join(', ') : <span className="muted">—</span>}</td>
                <td className="nowrap">{fmtDate(r.first)}</td>
                <td className="nowrap">{fmtDate(r.last)}</td>
                <td className="num nowrap">{r.lead ? leadText(r.lead) : '—'}</td>
                <td className="num">{r.nsig}</td>
                <td className="num">
                  <b>{r.score}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > limit && (
          <div className="more">
            <button className="btn" onClick={() => setLimit(limit + 400)}>
              Show more ({(rows.length - limit).toLocaleString('en-US')} left)
            </button>
          </div>
        )}
        {!rows.length && <div className="empty">No sites match these filters.</div>}
      </div>
    </div>
  );
}
