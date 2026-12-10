import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import type { Signal, Site, SiteDetail, SiteOrg } from '../lib/types';
import { MW_METHOD, ROLE_LABEL, STAGE_LABEL, WEIGHT_LABEL, fmtDate, fmtMW, fmtNum, leadText } from '../lib/util';
import { CopyButton, MW, SiteFlags, Src, StageChip } from './bits';
import { SatCompare } from './SatCompare';

type Tab = 'overview' | 'timeline' | 'people' | 'satellite' | 'action';
const TABS: [Tab, string][] = [
  ['overview', 'Overview'],
  ['timeline', 'Timeline'],
  ['people', 'People'],
  ['satellite', 'Satellite'],
  ['action', 'Action'],
];

const ROLE_GROUPS: [string, string[]][] = [
  ['Owner, developer and tenant', ['owner', 'developer', 'tenant', 'operator', 'sponsor']],
  ['Design team', ['architect', 'mep_engineer', 'civil_engineer', 'engineer']],
  ['Builders', ['contractor', 'subcontractor']],
  ['Equipment', ['cooling_oem', 'power_oem']],
  ['Also named on filings', ['applicant', 'utility', 'agency']],
];

export function SitePanel({ site }: { site: Site }) {
  const s = useStore();
  const [tab, setTab] = useState<Tab>('overview');
  const [d, setD] = useState<SiteDetail | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let live = true;
    setD(null);
    setMissing(false);
    s.getDetail(site).then((x) => {
      if (!live) return;
      if (x) setD(x);
      else setMissing(true);
    });
    return () => {
      live = false;
    };
  }, [site.id]); // eslint-disable-line

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && s.openSite(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sig = useMemo(() => new Map((d?.signals ?? []).map((x) => [x.id, x])), [d]);
  const place = [site.city, site.county ? `${site.county} County` : null, site.st].filter(Boolean).join(', ');

  return (
    <aside className="panel" aria-label={`Site: ${site.name}`}>
      <div className="panel-head">
        <button className="close" onClick={() => s.openSite(null)} aria-label="Close">
          ×
        </button>
        <div className="panel-kicker">
          {place || 'Location not stated'}
          {(site.loc === 'county' || site.loc === 'city') && <span className="est" title="The source names only the county or city, so the map point sits at its centre.">approx. location</span>}
        </div>
        <h2>{site.name}</h2>
        <div className="panel-meta">
          <StageChip ds={site.ds} inferred={site.inferred} />
          <span className="panel-mw">
            <MW site={site} />
          </span>
          <span className={`conf ${site.conf}`} title="High: an official filing names the owner and location. Medium: an official filing, or two independent sources agree. Low: one unofficial source.">
            {site.conf} confidence
          </span>
        </div>
        <div className="panel-flags">
          <SiteFlags site={site} />
        </div>
        <div className="panel-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}
              {id === 'timeline' && <span className="count">{site.nsig}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body">
        {missing ? (
          <p className="muted">Details for this site could not be loaded.</p>
        ) : !d ? (
          <p className="muted">Loading records…</p>
        ) : tab === 'overview' ? (
          <Overview site={site} d={d} sig={sig} onTab={setTab} />
        ) : tab === 'timeline' ? (
          <Timeline site={site} d={d} />
        ) : tab === 'people' ? (
          <People site={site} d={d} sig={sig} />
        ) : tab === 'satellite' ? (
          <SatCompare site={site} sat={d.sat} />
        ) : (
          <Action site={site} d={d} sig={sig} />
        )}
      </div>
    </aside>
  );
}

function typeLabel(meta: ReturnType<typeof useStore>['meta'], t: string) {
  return meta?.types[t]?.label ?? t;
}

function Overview({ site, d, sig, onTab }: { site: Site; d: SiteDetail; sig: Map<string, Signal>; onTab: (t: Tab) => void }) {
  const s = useStore();
  const first = d.first_official_signal ? sig.get(d.first_official_signal) : d.first_signal ? sig.get(d.first_signal) : null;
  const press = d.announce_signal ? sig.get(d.announce_signal) : null;
  const basis = d.stage_basis ? sig.get(d.stage_basis) : null;
  const fact = (k: string) => d.facts[k];
  const url = (id?: string) => (id ? sig.get(id)?.url : null);

  const sentence: string[] = [];
  const who = site.owner ?? 'An owner not yet named in the records';
  sentence.push(`${who} has a site at the ${STAGE_LABEL[site.ds].toLowerCase()} stage${site.county ? ` in ${site.county} County, ${site.st}` : site.st ? ` in ${site.st}` : ''}.`);
  if (first) sentence.push(`The earliest record we hold is a ${typeLabel(s.meta, first.type).toLowerCase()} dated ${fmtDate(first.date)}.`);
  if (d.mw) sentence.push(d.mw.method === 'stated' || d.mw.method === 'utility_request' ? `Its filings state ${fmtMW(d.mw.value)}.` : d.mw.method === 'announced' ? `${fmtMW(d.mw.value)} has been announced or reported, not yet seen in a filing.` : `We estimate about ${fmtMW(d.mw.value)} (${MW_METHOD[d.mw.method].toLowerCase()}).`);
  sentence.push(site.design.length ? `Design team on record: ${site.design.join(', ')}.` : 'No design firm is named on any record yet.');

  const rows: [string, React.ReactNode, string | null | undefined][] = [];
  if (d.mw) rows.push(['Size', <>{fmtMW(d.mw.value)} <span className="muted">· {MW_METHOD[d.mw.method]}{d.mw.note ? ` (${d.mw.note})` : ''}</span>{(d.mw.method === 'gensets' || d.mw.method === 'sqft') && <span className="est">est.</span>}</>, url(d.mw.signal)]);
  if (fact('generators')) rows.push(['Backup generators', <>{fmtNum(fact('generators').value)}{fact('generator_kw') ? ` × ${fmtNum(fact('generator_kw').value)} kW` : ''}</>, url(fact('generators').signal)]);
  if (fact('sqft')) rows.push(['Building area', `${fmtNum(fact('sqft').value)} sq ft`, url(fact('sqft').signal)]);
  if (fact('buildings')) rows.push(['Buildings', fmtNum(fact('buildings').value), url(fact('buildings').signal)]);
  if (fact('acres')) rows.push(['Land', `${fmtNum(fact('acres').value)} acres`, url(fact('acres').signal)]);
  if (fact('cost_usd')) rows.push(['Declared cost', `$${fmtNum(fact('cost_usd').value)}`, url(fact('cost_usd').signal)]);
  if (fact('cooling')) rows.push(['Cooling', String(fact('cooling').value), url(fact('cooling').signal)]);
  if (fact('power_path')) rows.push(['Power path', String(fact('power_path').value), url(fact('power_path').signal)]);
  if (fact('utility')) rows.push(['Utility', String(fact('utility').value), url(fact('utility').signal)]);
  if (fact('iso')) rows.push(['Grid operator', String(fact('iso').value), url(fact('iso').signal)]);
  if (site.tenant) rows.push(['Tenant / end user', site.tenant, fact('tenant_hint') ? url(fact('tenant_hint').signal) : null]);
  if (d.address) rows.push(['Address', d.address, null]);
  rows.push(['Stage evidence', basis ? `${typeLabel(s.meta, basis.type)}${basis.date ? ', ' + fmtDate(basis.date) : ''}` : '—', basis?.url]);

  const latest = [...d.signals].filter((x) => x.date).sort((a, b) => b.date!.localeCompare(a.date!)).slice(0, 3);
  const county = site.fips ? s.powerByFips.get(site.fips) : undefined;

  return (
    <>
      {d.summary ? (
        <section>
          <p className="summary">{d.summary.text}</p>
          <p className="note">Summary written from the records in the Timeline tab, {fmtDate(d.summary.date)}.</p>
        </section>
      ) : (
        <section>
          <p className="summary">{sentence.join(' ')}</p>
          <p className="note">Generated from the record fields below. Nothing here is inferred beyond what is labelled.</p>
        </section>
      )}

      <section className="lead">
        <div className="lead-step">
          <span className="lead-label">First official filing</span>
          <b>{fmtDate(site.first_off)}</b>
          {first && <Src url={first.url}>{typeLabel(s.meta, first.type)}</Src>}
        </div>
        <div className="lead-arrow" aria-hidden="true">
          →
        </div>
        <div className="lead-step">
          <span className="lead-label">First press we matched</span>
          <b>{site.announce ? fmtDate(site.announce) : 'None yet'}</b>
          {press && <Src url={press.url}>article</Src>}
        </div>
        <div className="lead-arrow" aria-hidden="true">
          =
        </div>
        <div className="lead-step">
          <span className="lead-label">Lead time</span>
          <b className={site.lead ? 'good' : ''}>{site.lead ? leadText(site.lead) : site.unann ? 'Still ahead' : '—'}</b>
        </div>
      </section>

      <section>
        <h3>Key facts</h3>
        <table className="facts">
          <tbody>
            {rows.map(([k, v, u]) => (
              <tr key={k}>
                <th>{k}</th>
                <td>
                  {v} <Src url={u} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {county && (
        <section>
          <h3>Power asked for in {county.county} County</h3>
          <p className="note">
            {county.n} grid request{county.n === 1 ? '' : 's'} totalling {fmtMW(county.mw)}
            {county.dc_mw ? `, ${fmtMW(county.dc_mw)} of it named as data center load` : ''}. The filings do not name the customer, so they are not tied to this site.
          </p>
          <ul className="sigs compact">
            {county.items.slice(0, 3).map((x) => (
              <li key={x.id} className="sig">
                <div className="sig-date">{x.date ? fmtDate(x.date) : 'Undated'}</div>
                <div className="sig-main">
                  <div className="sig-title">
                    {x.name ?? x.ref ?? 'Request'}
                    {x.mw ? ` · ${fmtMW(x.mw)}` : ''} <Src url={x.url} />
                  </div>
                  <div className="sig-facts">{[x.utility, x.ref, x.in_service ? `power wanted ${x.in_service}` : null].filter(Boolean).join(' · ')}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3>
          Latest signals
          <button className="linkish small" onClick={() => onTab('timeline')}>
            See all {site.nsig}
          </button>
        </h3>
        <ul className="sigs compact">
          {latest.map((x) => (
            <SignalRow key={x.id} x={x} />
          ))}
          {!latest.length && <li className="muted">No dated signals. This site comes from a dataset without dates.</li>}
        </ul>
      </section>
    </>
  );
}

function factLine(x: Signal): string {
  const f = x.facts;
  const out: string[] = [];
  if (f.mw) out.push(`${fmtMW(f.mw)}`);
  if (f.generators) out.push(`${fmtNum(f.generators)} generators${f.generator_kw ? ` × ${fmtNum(f.generator_kw)} kW` : ''}`);
  if (f.sqft) out.push(`${fmtNum(f.sqft)} sq ft`);
  if (f.acres) out.push(`${fmtNum(f.acres)} acres`);
  if (f.cost_usd) out.push(`$${fmtNum(f.cost_usd)}`);
  if (f.height_ft) out.push(`${fmtNum(f.height_ft)} ft`);
  if (f.status) out.push(String(f.status));
  if (f.permit_no) out.push(`No. ${f.permit_no}`);
  return out.join(' · ');
}

function SignalRow({ x, first }: { x: Signal; first?: boolean }) {
  const s = useStore();
  const t = s.meta?.types[x.type];
  const conn = s.connectors.find((c) => c.id === x.source);
  const line = factLine(x);
  return (
    <li className={first ? 'sig first' : 'sig'}>
      <div className="sig-date">{x.date ? fmtDate(x.date) : 'Undated'}</div>
      <div className="sig-main">
        <div className="sig-type">
          {t?.label ?? x.type}
          {t?.official && <span className="tag official" title="A primary public record">official record</span>}
          {x.method === 'extracted' && <span className="tag" title="Read out of a document rather than a structured field">extracted</span>}
          {first && <span className="tag firstsig">first signal</span>}
        </div>
        <div className="sig-title">{x.title}</div>
        {line && <div className="sig-facts">{line}</div>}
        {x.facts.quote && <blockquote className="sig-quote">“{String(x.facts.quote)}”</blockquote>}
        <div className="sig-src">
          {conn?.name ?? (x.curated ? 'Checked by hand' : x.source)} <Src url={x.url}>open</Src>
        </div>
      </div>
    </li>
  );
}

function Timeline({ site, d }: { site: Site; d: SiteDetail }) {
  const [asc, setAsc] = useState(false);
  const list = useMemo(() => {
    const dated = d.signals.filter((x) => x.date).sort((a, b) => (asc ? a.date!.localeCompare(b.date!) : b.date!.localeCompare(a.date!)));
    return [...dated, ...d.signals.filter((x) => !x.date)];
  }, [d, asc]);
  return (
    <section>
      <div className="row between">
        <p className="note">
          {site.nsig} signal{site.nsig === 1 ? '' : 's'} from {site.nsrc} source{site.nsrc === 1 ? '' : 's'}. Each one links to the record it came from.
        </p>
        <button className="linkish small" onClick={() => setAsc(!asc)}>
          {asc ? 'Newest first' : 'Oldest first'}
        </button>
      </div>
      <ul className="sigs">
        {list.map((x) => (
          <SignalRow key={x.id} x={x} first={x.id === d.first_signal} />
        ))}
      </ul>
    </section>
  );
}

function People({ site, d, sig }: { site: Site; d: SiteDetail; sig: Map<string, Signal> }) {
  const s = useStore();
  const place = site.county ?? site.city ?? site.st ?? '';
  const row = (o: SiteOrg) => {
    const q = encodeURIComponent(`${o.name} data center ${place}`);
    return (
      <li key={o.role + o.org} className="org">
        <div className="org-head">
          <b>{o.name}</b>
          <span className="muted">{ROLE_LABEL[o.role] ?? o.role}</span>
          {o.tie && (
            <span className={o.tie === 'competitor' ? 'flag risk' : 'flag tie'}>
              {o.tie === 'competitor' ? 'Competing tool' : `Cadence ${o.tie.replace(/_/g, ' ')}`} <Src url={o.tie_source} />
            </span>
          )}
        </div>
        {o.filed_as.length > 0 && <div className="org-sub">Filed as: {o.filed_as.join('; ')}</div>}
        <div className="org-sub">
          On {o.signals.length} record{o.signals.length === 1 ? '' : 's'}:{' '}
          {o.signals.slice(0, 4).map((id, i) => (
            <Src key={id} url={sig.get(id)?.url}>
              {fmtDate(sig.get(id)?.date) === '—' ? `record ${i + 1}` : fmtDate(sig.get(id)?.date)}
            </Src>
          ))}
        </div>
        <div className="org-links">
          <a href={`https://www.linkedin.com/search/results/people/?keywords=${q}`} target="_blank" rel="noreferrer noopener" title="Opens a LinkedIn search in your own account. Nothing is scraped.">
            Find people on LinkedIn ↗
          </a>
          <a href={`https://news.google.com/search?q=${q}`} target="_blank" rel="noreferrer noopener">
            News ↗
          </a>
          {s.orgs.some((x) => x.id === o.org) && (
            <button className="linkish" onClick={() => s.openOrg(o.org)}>
              All sites for this organisation
            </button>
          )}
        </div>
      </li>
    );
  };
  const used = new Set<string>();
  return (
    <>
      {ROLE_GROUPS.map(([title, roles]) => {
        const list = d.orgs.filter((o) => roles.includes(o.role));
        list.forEach((o) => used.add(o.role + o.org));
        if (title === 'Design team' && !list.length)
          return (
            <section key={title}>
              <h3>{title}</h3>
              <p className="callout">
                No design or engineering firm is named on any record yet. That is the opening: the team is still being formed or has not filed.
                {d.action.usual.length > 0 && (
                  <>
                    {' '}
                    On this owner&rsquo;s other tracked sites, filings name{' '}
                    <b>{d.action.usual.map((u) => `${u.name} (${ROLE_LABEL[u.role]?.toLowerCase() ?? u.role}, ${u.n} site${u.n > 1 ? 's' : ''})`).join(', ')}</b>. <span className="est">inferred</span>
                  </>
                )}
              </p>
            </section>
          );
        if (!list.length) return null;
        return (
          <section key={title}>
            <h3>{title}</h3>
            <ul className="orgs">{list.map(row)}</ul>
          </section>
        );
      })}
      <p className="note">Only organisations named on public records are shown. No personal contact details are collected.</p>
    </>
  );
}

function Action({ site, d, sig }: { site: Site; d: SiteDetail; sig: Map<string, Signal> }) {
  const s = useStore();
  const first = d.first_official_signal ? sig.get(d.first_official_signal) : null;
  const latest = [...d.signals].filter((x) => x.date).sort((a, b) => b.date!.localeCompare(a.date!))[0] ?? null;
  const tot = Object.values(s.weights).reduce((a, b) => a + b, 0) || 1;
  const parts = Object.keys(s.weights)
    .map((k) => ({ k, w: s.weights[k], v: site.fit[k] ?? 0, pts: Math.round((100 * s.weights[k] * (site.fit[k] ?? 0)) / tot), max: Math.round((100 * s.weights[k]) / tot) }))
    .sort((a, b) => b.max - a.max);

  const angle = useMemo(() => {
    const owner = site.owner ?? 'your team';
    const where = [site.city ?? (site.county ? `${site.county} County` : null), site.st].filter(Boolean).join(', ');
    const ref = latest ? `the ${typeLabel(s.meta, latest.type).toLowerCase()} dated ${fmtDate(latest.date)}` : 'the public filings';
    const size = d.mw ? (d.mw.method === 'stated' || d.mw.method === 'utility_request' ? ` (${fmtMW(d.mw.value)} per the filing)` : d.mw.method === 'announced' ? ` (${fmtMW(d.mw.value)} as announced)` : ` (roughly ${fmtMW(d.mw.value)} by our estimate from the permit)`) : '';
    const hook =
      site.ds === 'build' || site.ds === 'live'
        ? 'As the site moves toward handover, a physics-based operations twin lets the operations team test capacity and cooling changes before making them.'
        : site.ai
          ? 'For high-density and liquid-cooled halls, design teams use Cadence Reality DC Design to validate airflow and liquid-cooling layouts before they are locked in.'
          : 'This is the stage where cooling and power layouts get fixed, and where simulating the hall in Cadence Reality DC Design saves the most rework.';
    return `I saw ${ref} for ${owner}'s project${where ? ' in ' + where : ''}${size}. ${hook}`;
  }, [site, d, latest, s.meta]);

  const crm = useMemo(
    () => ({
      Account: { Name: site.owner ?? null, Industry: 'Data Centers', BillingState: site.st, Type: site.partner.length ? 'Partner / customer ecosystem' : 'Prospect' },
      Opportunity: {
        Name: `${site.name} · Reality Digital Twin`,
        StageName: 'Prospecting',
        LeadSource: 'Signal tracker (public records)',
        Amount: null,
        Site_Stage__c: STAGE_LABEL[site.ds],
        Site_MW__c: site.mw,
        Site_MW_Method__c: site.mwm,
        Site_County__c: site.county,
        Site_State__c: site.st,
        Site_Lat__c: site.lat,
        Site_Lon__c: site.lon,
        First_Official_Filing__c: site.first_off,
        Last_Signal__c: site.last,
        Fit_Score__c: site.score,
        Play__c: d.action.play,
        NextStep: d.action.steps[0] ?? null,
        Source_URLs__c: [...new Set(d.signals.map((x) => x.url).filter(Boolean))].slice(0, 8),
      },
      Stakeholders: d.orgs.map((o) => ({ Organization: o.name, Role: ROLE_LABEL[o.role] ?? o.role, Cadence_Tie: o.tie })),
      Tracker_Site_Id: site.id,
    }),
    [site, d],
  );

  const watched = (w: Partial<{ site: string; st: string; county: string; owner: string }>) => s.watches.some((x) => (w.site ? x.site === w.site : x.st === w.st && x.county === w.county && x.owner === w.owner && !x.site));

  return (
    <>
      <section className="fit">
        <div className="fit-score">
          <b>{site.score}</b>
          <span>Cadence fit</span>
        </div>
        <div className="fit-bars">
          {parts.map((p) => (
            <div key={p.k} className="fit-row" title={`${p.pts} of ${p.max} points`}>
              <span className="fit-name">{WEIGHT_LABEL[p.k]}</span>
              <span className="fit-track">
                <i style={{ width: `${Math.round(p.v * 100)}%` }} />
              </span>
              <span className="fit-pts">
                {p.pts}/{p.max}
              </span>
            </div>
          ))}
        </div>
      </section>
      <p className="note">The score is a weighted sum of the seven factors above. Change the weights on the Call list page.</p>

      <section>
        <h3>Next best action: {d.action.play}</h3>
        <ol className="steps">
          {d.action.steps.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
        {first && (
          <p className="note">
            Earliest official filing: {typeLabel(s.meta, first.type)}, {fmtDate(first.date)}. <Src url={first.url} />
          </p>
        )}
      </section>

      <section>
        <h3>Outreach angle</h3>
        <p className="angle">{angle}</p>
        <div className="row">
          <CopyButton text={angle} label="Copy angle" />
          <span className="note">A starting draft built from the cited records. Edit before sending.</span>
        </div>
      </section>

      <section>
        <h3>Send to CRM</h3>
        <pre className="code">{JSON.stringify(crm, null, 2)}</pre>
        <div className="row">
          <CopyButton text={() => JSON.stringify(crm, null, 2)} label="Copy CRM payload" className="btn primary" />
          <span className="note">Salesforce-style Account and Opportunity fields. Nothing is written anywhere; deal value is left empty on purpose.</span>
        </div>
      </section>

      <section>
        <h3>Watch and compare</h3>
        <div className="row wrap">
          <button className="btn" onClick={() => s.toggleCompare(site.id)}>
            {s.compare.includes(site.id) ? 'Remove from comparison' : 'Add to comparison'}
          </button>
          <button className="btn" disabled={watched({ site: site.id })} onClick={() => s.addWatch({ label: site.name, site: site.id })}>
            {watched({ site: site.id }) ? 'Watching this site' : 'Watch this site'}
          </button>
          {site.county && site.st && (
            <button className="btn" disabled={watched({ st: site.st, county: site.county })} onClick={() => s.addWatch({ label: `${site.county} County, ${site.st}`, st: site.st!, county: site.county! })}>
              Watch {site.county} County
            </button>
          )}
          {site.owner && (
            <button className="btn" disabled={watched({ owner: site.owner })} onClick={() => s.addWatch({ label: site.owner!, owner: site.owner! })}>
              Watch {site.owner}
            </button>
          )}
        </div>
        <p className="note">Watches show up on the Digest page with everything that matched this week.</p>
      </section>
    </>
  );
}
