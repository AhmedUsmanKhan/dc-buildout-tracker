import { useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import type { OrgRow, Site } from '../lib/types';
import { ROLE_LABEL, downloadText, fmtDate, fmtMW } from '../lib/util';
import { MW, StageChip, Stat } from '../components/bits';

const TYPE_LABEL: Record<string, string> = {
  hyperscaler: 'Hyperscaler',
  colo_developer: 'Colocation developer',
  neocloud: 'AI cloud provider',
  general_contractor: 'General contractor',
  subcontractor: 'Subcontractor',
  architect: 'Architect',
  mep_engineer: 'MEP engineer',
  civil_engineer: 'Civil engineer',
  utility: 'Utility',
  power_oem: 'Power equipment maker',
  cooling_oem: 'Cooling equipment maker',
  competitor_tool: 'Competing tool vendor',
};
const DESIGN_ROLES = ['architect', 'mep_engineer', 'civil_engineer', 'engineer'];
const BUILD_ROLES = ['contractor', 'subcontractor'];
const OWNER_ROLES = ['owner', 'developer', 'tenant', 'operator'];

const KINDS: { id: string; label: string; test: (o: OrgRow) => boolean }[] = [
  { id: 'design', label: 'Design firms', test: (o) => DESIGN_ROLES.includes(o.type) || DESIGN_ROLES.some((r) => o.roles[r]) },
  { id: 'build', label: 'Contractors', test: (o) => ['general_contractor', 'subcontractor'].includes(o.type) || BUILD_ROLES.some((r) => o.roles[r]) },
  { id: 'owner', label: 'Owners and developers', test: (o) => OWNER_ROLES.some((r) => o.roles[r]) },
  { id: 'tie', label: 'Cadence-related', test: (o) => !!o.tie && o.tie !== 'competitor' },
  { id: 'all', label: 'All', test: () => true },
];

export const tieLabel = (tie: string) => (tie === 'competitor' ? 'Competing tool' : tie === 'dsx_ecosystem' ? 'NVIDIA ecosystem (indirect)' : `Cadence ${tie.replace(/_/g, ' ')}`);
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One page per organisation: every site it is named on, and in what role. */
export function OrgsView() {
  const s = useStore();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('design');
  const [limit, setLimit] = useState(80);

  const list = useMemo(() => {
    const test = KINDS.find((k) => k.id === kind)!.test;
    const needle = q.trim().toLowerCase();
    return s.orgs.filter((o) => (needle ? o.name.toLowerCase().includes(needle) : test(o))).sort((a, b) => b.pipeline_sites - a.pipeline_sites || b.sites - a.sites || a.name.localeCompare(b.name));
  }, [s.orgs, q, kind]);

  const org = (s.orgId ? s.orgs.find((o) => o.id === s.orgId) : null) ?? null;
  const rows = useMemo(() => {
    if (!org) return [];
    const m = new Map<string, string[]>();
    for (const [id, role] of org.at ?? org.top.map((t) => [t[0], ''] as [string, string])) {
      if (!m.has(id)) m.set(id, []);
      if (role && !m.get(id)!.includes(role)) m.get(id)!.push(role);
    }
    return [...m.entries()]
      .map(([id, roles]) => ({ site: s.byId.get(id), roles }))
      .filter((x): x is { site: Site; roles: string[] } => !!x.site)
      .sort((a, b) => Number(a.site.ds === 'live') - Number(b.site.ds === 'live') || (b.site.last ?? '').localeCompare(a.site.last ?? ''));
  }, [org, s.byId]);

  const exportCsv = () => {
    if (!org) return;
    const lines = [['organisation', 'role', 'site', 'state', 'county', 'stage', 'mw', 'owner', 'first_signal', 'last_signal'].join(',')];
    for (const { site: x, roles } of rows) lines.push([org.name, roles.map((r) => ROLE_LABEL[r] ?? r).join('; '), x.name, x.st, x.county, x.ds, x.mw, x.owner, x.first, x.last].map(csvCell).join(','));
    downloadText(`signal-${org.id}.csv`, lines.join('\n'), 'text/csv');
  };

  return (
    <div className="page orgs-page">
      <div className="page-head">
        <div>
          <h1>Organisations</h1>
          <p className="lede">Every firm named in the public record, with the sites it appears on. Only organisations are listed; no personal contact details are held.</p>
        </div>
      </div>
      <div className="orgs-layout">
        <aside className="card orgs-list">
          <input className="input" type="search" placeholder="Search organisations…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search organisations" />
          <div className="seg wrap" role="group" aria-label="Organisation type">
            {KINDS.map((k) => (
              <button key={k.id} className={!q && k.id === kind ? 'on' : ''} onClick={() => { setKind(k.id); setQ(''); }}>
                {k.label}
              </button>
            ))}
          </div>
          <div className="muted small">{list.length.toLocaleString('en-US')} organisations, most pipeline sites first</div>
          <ul>
            {list.slice(0, limit).map((o) => (
              <li key={o.id}>
                <button className={org?.id === o.id ? 'on' : ''} onClick={() => s.openOrg(o.id)}>
                  <span className="o-name">
                    {o.name}
                    {o.tie && o.tie !== 'competitor' && <span className="mini tie">{o.tie === 'dsx_ecosystem' ? 'NVIDIA ecosystem' : 'Cadence tie'}</span>}
                  </span>
                  <span className="muted small">
                    {[TYPE_LABEL[o.type], `${o.pipeline_sites} in pipeline`, `${o.sites} site${o.sites === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.length > limit && (
            <button className="linkish small" onClick={() => setLimit(limit + 200)}>
              Show more ({list.length - limit} left)
            </button>
          )}
          {!list.length && <p className="muted">No organisation matches.</p>}
        </aside>

        <section className="orgs-detail">
          {!org ? (
            <div className="card empty">Choose an organisation to see every site it is named on.</div>
          ) : (
            <>
              <div className="card">
                <div className="card-head">
                  <div>
                    <h2 className="org-title">{org.name}</h2>
                    <div className="muted">
                      {TYPE_LABEL[org.type] ?? 'Organisation named in filings'}
                      {org.tie && <span className={org.tie === 'competitor' ? 'mini risk' : 'mini tie'}>{tieLabel(org.tie)}</span>}
                    </div>
                  </div>
                  <div className="row gap">
                    <button className="btn" onClick={() => s.showOnMap(org.name)}>
                      Show on map
                    </button>
                    <button className="btn" onClick={exportCsv}>
                      Export CSV
                    </button>
                  </div>
                </div>
                <div className="stats tight">
                  <Stat label="Sites named on" value={org.sites.toLocaleString('en-US')} />
                  <Stat label="In the pipeline" value={org.pipeline_sites.toLocaleString('en-US')} sub="not yet operating" />
                  <Stat label="Pipeline capacity" value={org.pipeline_mw ? fmtMW(org.pipeline_mw) : '—'} sub="all sites it is named on" />
                  <Stat label="States" value={Object.keys(org.states).length} sub={Object.entries(org.states).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([st, n]) => `${st} ${n}`).join(', ')} />
                </div>
                <div className="muted small">
                  Roles on record:{' '}
                  {Object.entries(org.roles)
                    .sort((a, b) => b[1] - a[1])
                    .map(([r, n]) => `${ROLE_LABEL[r] ?? r} (${n})`)
                    .join(', ')}
                </div>
              </div>
              <div className="table-wrap">
                <table className="grid">
                  <thead>
                    <tr>
                      <th>Site</th>
                      <th>Role on this site</th>
                      <th>Location</th>
                      <th>Stage</th>
                      <th className="num">Size</th>
                      <th>Owner</th>
                      <th>Last signal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ site: x, roles }) => (
                      <tr key={x.id} onClick={() => s.openSite(x.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && s.openSite(x.id)}>
                        <td className="name">
                          {x.name}
                          {x.unann && <span className="mini ahead">ahead of press</span>}
                        </td>
                        <td>{roles.map((r) => ROLE_LABEL[r] ?? r).join(', ') || '—'}</td>
                        <td>{[x.county ? `${x.county} Co.` : x.city, x.st].filter(Boolean).join(', ') || '—'}</td>
                        <td>
                          <StageChip ds={x.ds} inferred={x.inferred} />
                        </td>
                        <td className="num">
                          <MW site={x} />
                        </td>
                        <td>{x.owner ?? <span className="muted">Not named</span>}</td>
                        <td className="nowrap">{fmtDate(x.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && <div className="empty">No sites on record for this organisation.</div>}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
