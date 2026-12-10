import { useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import { DEFAULT_WEIGHTS, ROLE_LABEL, WEIGHT_LABEL, fmtDate, fmtMW } from '../lib/util';
import { MW, SiteFlags, StageChip } from '../components/bits';

const FIRM_TYPES: Record<string, string> = {
  architect: 'Architect',
  mep_engineer: 'MEP engineer',
  civil_engineer: 'Civil engineer',
  general_contractor: 'General contractor',
  subcontractor: 'Subcontractor',
  cooling_oem: 'Cooling equipment',
  power_oem: 'Power equipment',
};

export function CallsView() {
  const s = useStore();
  const [st, setSt] = useState('');
  const [recent, setRecent] = useState<'30' | '90' | 'all'>('90');
  const [showWeights, setShowWeights] = useState(false);
  const [firmKind, setFirmKind] = useState<'design' | 'build' | 'all'>('design');

  const states = useMemo(() => [...new Set(s.sites.filter((x) => x.ds !== 'live' && x.st).map((x) => x.st!))].sort(), [s.sites]);
  const today = s.meta?.today ?? new Date().toISOString().slice(0, 10);
  const list = useMemo(() => {
    const cut = recent === 'all' ? null : new Date(Date.parse(today) - Number(recent) * 86400e3).toISOString().slice(0, 10);
    return s.sites
      .filter((x) => x.ds !== 'live' && (!st || x.st === st) && (!cut || (x.last && x.last >= cut)))
      .sort((a, b) => b.score - a.score || (b.mw ?? 0) - (a.mw ?? 0))
      .slice(0, 25);
  }, [s.sites, st, recent, today]);

  const firms = useMemo(() => {
    const want = firmKind === 'design' ? ['architect', 'mep_engineer', 'civil_engineer'] : firmKind === 'build' ? ['general_contractor', 'subcontractor'] : Object.keys(FIRM_TYPES);
    return s.orgs
      .filter((o) => want.includes(o.type) || (firmKind !== 'build' && ['architect', 'mep_engineer', 'civil_engineer', 'engineer'].some((r) => o.roles[r])) || (firmKind !== 'design' && o.roles.contractor))
      .filter((o) => !st || o.states[st])
      .sort((a, b) => b.pipeline_sites - a.pipeline_sites || b.sites - a.sites)
      .slice(0, 30);
  }, [s.orgs, firmKind, st]);

  return (
    <div className="page calls">
      <div className="page-head">
        <div>
          <h1>Call list</h1>
          <p className="lede">The pipeline sites most worth a call right now, ranked by Cadence fit. Open a site for the people, the outreach angle and the CRM payload.</p>
        </div>
        <div className="row">
          <select className="input" value={st} onChange={(e) => setSt(e.target.value)} aria-label="Territory">
            <option value="">All territories</option>
            {states.map((x) => (
              <option key={x} value={x}>
                {s.meta?.states[x] ?? x}
              </option>
            ))}
          </select>
          <select className="input" value={recent} onChange={(e) => setRecent(e.target.value as any)} aria-label="Recency">
            <option value="30">Active in the last 30 days</option>
            <option value="90">Active in the last 90 days</option>
            <option value="all">Any time</option>
          </select>
          <button className="btn" onClick={() => setShowWeights(!showWeights)}>
            {showWeights ? 'Hide weights' : 'Edit weights'}
          </button>
        </div>
      </div>

      {showWeights && (
        <section className="card weights">
          <div className="row between">
            <h3>What makes a site a good fit</h3>
            <button className="linkish small" onClick={() => s.setWeights({ ...DEFAULT_WEIGHTS })}>
              Reset to defaults
            </button>
          </div>
          <div className="weights-grid">
            {Object.keys(DEFAULT_WEIGHTS).map((k) => (
              <label key={k}>
                <span>{WEIGHT_LABEL[k]}</span>
                <input type="range" min={0} max={40} value={s.weights[k] ?? 0} onChange={(e) => s.setWeights({ ...s.weights, [k]: Number(e.target.value) })} />
                <b>{s.weights[k] ?? 0}</b>
              </label>
            ))}
          </div>
          <p className="note">Each factor is scored 0 to 1 for every site, multiplied by its weight, and scaled to 100. Weights are saved in this browser.</p>
        </section>
      )}

      <div className="calls-cols">
        <section>
          <ol className="calllist">
            {list.map((x, i) => (
              <li key={x.id}>
                <button className="callcard" onClick={() => s.openSite(x.id)}>
                  <span className="rank">{i + 1}</span>
                  <span className="call-main">
                    <span className="call-title">{x.name}</span>
                    <span className="call-meta">
                      <StageChip ds={x.ds} inferred={x.inferred} />
                      <MW site={x} />
                      <span className="muted">{[x.county ? `${x.county} Co.` : null, x.st].filter(Boolean).join(', ')}</span>
                    </span>
                    <span className="call-why">
                      <b>{x.play}.</b> Last signal {fmtDate(x.last)}
                      {x.design.length ? ` · design team: ${x.design.slice(0, 2).join(', ')}` : ' · no design firm on record'}
                    </span>
                    <span className="call-flags">
                      <SiteFlags site={x} />
                    </span>
                  </span>
                  <span className="call-score" title="Cadence fit score">
                    {x.score}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {!list.length && <div className="empty">No pipeline sites match. Widen the recency window or pick another territory.</div>}
        </section>

        <section className="card firms">
          <div className="row between">
            <h3>Firms to target</h3>
            <div className="seg">
              {(
                [
                  ['design', 'Design'],
                  ['build', 'Builders'],
                  ['all', 'All'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} className={firmKind === k ? 'on' : ''} onClick={() => setFirmKind(k)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="note">Firms named on filings across the tracked sites{st ? ` in ${s.meta?.states[st] ?? st}` : ''}. One relationship with a firm reaches every site it works on.</p>
          <table className="grid small">
            <thead>
              <tr>
                <th>Firm</th>
                <th>Role</th>
                <th className="num">Pipeline sites</th>
                <th className="num">Pipeline MW</th>
              </tr>
            </thead>
            <tbody>
              {firms.map((o) => (
                <tr
                  key={o.id}
                  onClick={() => {
                    s.setView('tracker');
                    setTimeout(() => s.setFilters({ q: o.name }), 0);
                  }}
                  tabIndex={0}
                >
                  <td className="name">
                    {o.name}
                    {o.tie && <span className={o.tie === 'competitor' ? 'mini risk' : 'mini tie'}>{o.tie === 'competitor' ? 'competing tool' : 'Cadence tie'}</span>}
                  </td>
                  <td>{FIRM_TYPES[o.type] ?? ROLE_LABEL[Object.keys(o.roles)[0]] ?? '—'}</td>
                  <td className="num">{o.pipeline_sites}</td>
                  <td className="num">{o.pipeline_mw ? fmtMW(o.pipeline_mw) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!firms.length && <p className="muted">No firms of this kind are named on the records yet.</p>}
        </section>
      </div>
    </div>
  );
}
