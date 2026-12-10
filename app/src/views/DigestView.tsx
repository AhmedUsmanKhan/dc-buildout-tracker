import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../lib/store';
import type { DStage, Site } from '../lib/types';
import { STAGE_LABEL, STAGE_ORDER, fmtDate, fmtMW, leadText, watchMatches } from '../lib/util';
import { CopyButton, MW, Src, StageChip, Stat } from '../components/bits';
import { ExecReport, type ReportData } from '../components/ExecReport';

const RANGES = [
  { days: 7, label: 'Week', noun: 'this week', span: 'the last 7 days' },
  { days: 30, label: 'Month', noun: 'this month', span: 'the last 30 days' },
  { days: 90, label: 'Quarter', noun: 'this quarter', span: 'the last 90 days' },
] as const;

const RISK_RE = /moratorium|oppos|lawsuit|denied|reject|withdraw|paused|cancel|protest|\bban\b/i;

/** Different ways to rank the call list. Every lens is limited to sites not yet operating. */
const LENSES: { id: string; label: string; why: string; test: (x: Site, recent: (iso: string | null) => boolean) => boolean; sort?: (a: Site, b: Site) => number }[] = [
  { id: 'active', label: 'Best fit, recently active', why: 'Highest fit score among sites with a new record in the period', test: (x, recent) => recent(x.last) },
  { id: 'fit', label: 'Best fit overall', why: 'Highest fit score across the whole pipeline', test: () => true },
  { id: 'unann', label: 'No press matched', why: 'Official filing on record and no press coverage matched', test: (x) => !!x.unann },
  { id: 'partner', label: 'Cadence customer or partner on site', why: 'An organisation with a public Cadence tie is named on the site', test: (x) => x.tk === 'direct' },
  { id: 'nodesign', label: 'No design firm named yet', why: 'Early-stage sites where no design firm is on record', test: (x) => !x.design.length && ['rumor', 'land', 'power'].includes(x.ds) },
  { id: 'ai', label: 'AI and high-density sites', why: 'Sites flagged as AI or high-density load', test: (x) => !!x.ai },
  { id: 'big', label: 'Largest by size', why: 'Largest megawatt figure on record', test: (x) => x.mw !== null, sort: (a, b) => (b.mw ?? 0) - (a.mw ?? 0) },
];

function SiteList({ items, empty, first = 6, meta }: { items: Site[]; empty: string; first?: number; meta: (x: Site) => ReactNode }) {
  const s = useStore();
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="muted">{empty}</p>;
  const shown = all ? items : items.slice(0, first);
  return (
    <>
      <ul className="brief">
        {shown.map((b, i) => (
          <li key={b.id}>
            <button onClick={() => s.openSite(b.id)}>
              <span className="brief-title">
                <span className="rank">{i + 1}</span>
                {b.name}
              </span>
              <span className="brief-meta">
                <StageChip ds={b.ds} />
                <MW site={b} />
                <span className="muted">
                  {[b.county ? `${b.county} Co.` : null, b.st].filter(Boolean).join(', ')} · {meta(b)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {items.length > first && (
        <button className="linkish small more-link" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}

function MoreList<T>({ items, first, render }: { items: T[]; first: number; render: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="risks">{(all ? items : items.slice(0, first)).map(render)}</ul>
      {items.length > first && (
        <button className="linkish small more-link" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </>
  );
}

export function DigestView() {
  const s = useStore();
  const d = s.digest;
  const [form, setForm] = useState<{ st: string; county: string; owner: string; stage: '' | DStage }>({ st: '', county: '', owner: '', stage: '' });
  const [rangeDays, setRangeDays] = useState<number>(7);
  const [lensId, setLensId] = useState('active');
  const [callN, setCallN] = useState(5);
  const [openStory, setOpenStory] = useState<string | null>(null);
  const [report, setReport] = useState(false);

  const states = useMemo(() => [...new Set(s.sites.map((x) => x.st).filter(Boolean) as string[])].sort(), [s.sites]);
  const counties = useMemo(() => [...new Set(s.sites.filter((x) => x.st === form.st && x.county).map((x) => x.county!))].sort(), [s.sites, form.st]);
  const owners = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of s.sites) if (x.owner && x.ds !== 'live') m.set(x.owner, (m.get(x.owner) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([o]) => o);
  }, [s.sites]);

  const watchHits = useMemo(
    () =>
      s.watches.map((w) => {
        const all = s.sites.filter((x) => watchMatches(w, x));
        return { w, total: all.length, fresh: all.filter((x) => x.new7), month: all.filter((x) => x.new30 && !x.new7) };
      }),
    [s.watches, s.sites],
  );

  if (!d) return <div className="page"><div className="empty">The digest is built on the next refresh.</div></div>;

  const range = RANGES.find((r) => r.days === rangeDays)!;
  const end = Date.parse(d.week_ending);
  const age = (iso: string | null | undefined) => (iso ? Math.floor((end - Date.parse(iso.slice(0, 10))) / 864e5) : Infinity);
  const within = (iso: string | null | undefined, n: number) => age(iso) >= 0 && age(iso) <= n;
  const recent = (iso: string | null) => within(iso, Math.max(30, range.days));

  const pipeline = s.sites.filter((x) => x.ds !== 'live');
  const byLast = (a: Site, b: Site) => (b.last ?? '').localeCompare(a.last ?? '') || b.score - a.score;
  const newSites = pipeline.filter((x) => within(x.first, range.days)).sort((a, b) => (b.first ?? '').localeCompare(a.first ?? '') || b.score - a.score);
  const active = pipeline.filter((x) => within(x.last, range.days) && !within(x.first, range.days)).sort(byLast);
  const lens = LENSES.find((l) => l.id === lensId)!;
  const callPool = pipeline.filter((x) => lens.test(x, recent)).sort(lens.sort ?? ((a, b) => b.score - a.score || (b.mw ?? 0) - (a.mw ?? 0)));
  const calls = callPool.slice(0, callN);
  const feedIn = s.feed.filter((f) => within(f.date, range.days));
  const risks = s.feed.filter((f) => within(f.date, Math.max(14, range.days)) && RISK_RE.test(f.title));
  const hiring = (d.hiring ?? []).filter((h) => !h.date || within(h.date, Math.max(30, range.days)));
  const typeCount = new Map<string, number>();
  for (const f of feedIn) typeCount.set(f.type, (typeCount.get(f.type) ?? 0) + 1);
  const byType = [...typeCount.entries()].map(([type, n]) => ({ type, n, label: (s.meta?.types as Record<string, { label: string }> | undefined)?.[type]?.label ?? type.replace(/_/g, ' ') })).sort((a, b) => b.n - a.n);
  const maxType = Math.max(1, ...byType.map((x) => x.n));
  const riskSites = pipeline.filter((x) => x.risk).length;
  const gridNew = s.power.reduce((a, p) => a + (p.new30 ?? 0), 0);
  const where = (x: Site) => [x.county ? `${x.county} Co.` : x.city, x.st].filter(Boolean).join(', ');
  const link = (id: string) => `${location.origin}${location.pathname}#/map?site=${id}`;
  const periodLabel = range.days === 7 ? `Week ending ${fmtDate(d.week_ending)}` : `${range.days} days to ${fmtDate(d.week_ending)}`;

  // One-line headlines for a fast read. Each is a count or a fact taken from the lists below.
  const glance: { text: string; site?: string; url?: string | null }[] = [];
  if (newSites.length) glance.push({ text: `${newSites.length} new site${newSites.length === 1 ? '' : 's'} entered the pipeline ${range.noun}. Latest: ${newSites[0].name}${where(newSites[0]) ? ' (' + where(newSites[0]) + ')' : ''}.`, site: newSites[0].id });
  else glance.push({ text: `No new sites entered the pipeline ${range.noun}.` });
  if (active.length) glance.push({ text: `${active.length} known site${active.length === 1 ? '' : 's'} had a new public record. Most recent: ${active[0].name}, ${fmtDate(active[0].last)}.`, site: active[0].id });
  if (calls[0]) glance.push({ text: `First call: ${calls[0].name}${calls[0].owner ? ' (' + calls[0].owner + ')' : ''}, ${STAGE_LABEL[calls[0].ds].toLowerCase()}${calls[0].mw ? ', ' + fmtMW(calls[0].mw) : ''}.`, site: calls[0].id });
  if (hiring[0]) glance.push({ text: `${hiring[0].employer} has ${hiring[0].roles} open site roles in ${[hiring[0].city, hiring[0].st].filter(Boolean).join(', ')}.`, url: hiring[0].url });
  if (risks[0]) glance.push({ text: `${risks.length} risk headline${risks.length === 1 ? '' : 's'}. Latest: ${risks[0].title}`, url: risks[0].url });
  if (gridNew) glance.push({ text: `${gridNew} unnamed grid request${gridNew === 1 ? '' : 's'} filed in the last 30 days.` });
  glance.push({ text: `${d.counts.unannounced.toLocaleString('en-US')} pipeline sites have an official filing and no press coverage matched.` });

  const asText = () => {
    const L: string[] = [];
    L.push(`Data center build-out digest: ${periodLabel.toLowerCase()}`, '');
    L.push(`Pipeline: ${d.counts.pipeline_sites.toLocaleString('en-US')} sites. ${fmtMW(d.counts.pipeline_mw_stated)} stated in filings, ${fmtMW(d.counts.pipeline_mw_announced ?? 0)} announced but not yet filed, and about ${fmtMW(d.counts.pipeline_mw_estimated)} estimated from permits.`);
    L.push(`${feedIn.length} new public-record signals ${range.noun}. ${d.counts.unannounced} pipeline sites have an official filing and no press coverage matched yet.`, '');
    L.push(`TOP ${calls.length} TO CALL (${lens.label.toLowerCase()})`);
    calls.forEach((b, i) => L.push(`${i + 1}. ${b.name} (${where(b)}): ${STAGE_LABEL[b.ds]}${b.mw ? ', ' + fmtMW(b.mw) + (b.mwm === 'gensets' || b.mwm === 'sqft' ? ' est.' : '') : ''}. ${b.play}. ${link(b.id)}`));
    L.push('', `NEW SITES ${range.noun.toUpperCase()}`);
    if (!newSites.length) L.push('None.');
    newSites.slice(0, 12).forEach((b) => L.push(`- ${b.name} (${b.st ?? '—'}): ${STAGE_LABEL[b.ds]}. First signal ${fmtDate(b.first)}. ${link(b.id)}`));
    L.push('', 'NEW ACTIVITY ON KNOWN SITES');
    if (!active.length) L.push('None.');
    active.slice(0, 12).forEach((b) => L.push(`- ${b.name} (${b.st ?? '—'}): ${STAGE_LABEL[b.ds]}. Last signal ${fmtDate(b.last)}. ${link(b.id)}`));
    if (risks.length) {
      L.push('', 'RISK WATCH');
      risks.slice(0, 8).forEach((r) => L.push(`- ${fmtDate(r.date)}: ${r.title} ${r.url ?? ''}`));
    }
    L.push('', 'Built from public records. Estimates are labelled; every site page links to its source documents.');
    return L.join('\n');
  };

  const reportData: ReportData = {
    periodLabel,
    rangeNoun: range.noun,
    headlines: glance.slice(0, 5).map((g) => g.text),
    kpis: [
      { label: 'Sites in the pipeline', value: d.counts.pipeline_sites.toLocaleString('en-US'), sub: `${d.counts.live_sites.toLocaleString('en-US')} more already live` },
      { label: 'Capacity stated in filings', value: fmtMW(d.counts.pipeline_mw_stated), sub: `${fmtMW(d.counts.pipeline_mw_announced ?? 0)} more announced` },
      { label: 'No press matched', value: d.counts.unannounced.toLocaleString('en-US'), sub: 'official filing, no coverage matched' },
      { label: `New records ${range.noun}`, value: feedIn.length.toLocaleString('en-US'), sub: `${newSites.length} new sites, ${active.length} known sites` },
    ],
    pipeline,
    calls: callPool.slice(0, Math.max(10, callN)),
    callsLabel: lens.why,
    newSites,
    active,
    risks,
    stories: s.stories,
    sourcesLive: s.connectors.length,
    sourcesCatalogued: s.meta?.counts.sources_catalogued ?? 0,
  };

  return (
    <div className="page digest">
      {report && <ExecReport data={reportData} onClose={() => setReport(false)} />}
      <div className="page-head">
        <div>
          <h1>Digest</h1>
          <p className="lede">{periodLabel}. What is new in the public record, who to call, and what your watches caught.</p>
        </div>
        <div className="row">
          <div className="seg big" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button key={r.days} className={r.days === rangeDays ? 'on' : ''} onClick={() => setRangeDays(r.days)}>
                {r.label}
              </button>
            ))}
          </div>
          <button className="btn primary" onClick={() => setReport(true)}>
            Executive report (PDF)
          </button>
          <CopyButton text={asText} label="Copy as email" className="btn" />
        </div>
      </div>

      <section className="card glance">
        <h2>At a glance</h2>
        <ul>
          {glance.map((g, i) => (
            <li key={i}>
              {g.site ? (
                <button className="linkish plain" onClick={() => s.openSite(g.site!)}>
                  {g.text}
                </button>
              ) : (
                g.text
              )}{' '}
              {g.url && <Src url={g.url} />}
            </li>
          ))}
        </ul>
      </section>

      <div className="stats">
        <Stat label="Sites in the pipeline" value={d.counts.pipeline_sites.toLocaleString('en-US')} sub={`${d.counts.live_sites.toLocaleString('en-US')} more already live`} />
        <Stat label="Capacity stated in filings" value={fmtMW(d.counts.pipeline_mw_stated)} sub={`${fmtMW(d.counts.pipeline_mw_announced ?? 0)} more announced, about ${fmtMW(d.counts.pipeline_mw_estimated)} estimated`} />
        <Stat label={`New signals ${range.noun}`} value={feedIn.length.toLocaleString('en-US')} sub={`${newSites.length} new sites, ${active.length} known sites active`} />
        <Stat label="No press matched" value={d.counts.unannounced.toLocaleString('en-US')} sub="official filing, no coverage matched" />
        {s.meta?.counts.median_lead_days ? <Stat label="Median lead time" value={leadText(s.meta.counts.median_lead_days)} sub={`first filing to first matched press, ${s.meta.counts.lead_n} sites, not hand-checked`} /> : null}
      </div>

      {s.stories.length > 0 && (
        <section>
          <h2>We would have known earlier</h2>
          <div className="stories compact">
            {s.stories.map((st) => (
              <article key={st.title} className="story">
                <div className="story-lead">
                  <b>{leadText(st.lead_days)}</b>
                  <span>ahead</span>
                </div>
                <div>
                  <h3>{st.title}</h3>
                  <div className="muted">{st.place}</div>
                  {openStory === st.title && (
                    <>
                      <div className="story-line">
                        <span className="lead-label">Public record</span> {fmtDate(st.early.date)}: {st.early.label} <Src url={st.early.url}>{st.early.source}</Src>
                      </div>
                      <div className="story-line">
                        <span className="lead-label">Announcement</span> {fmtDate(st.public.date)}: {st.public.label} <Src url={st.public.url}>{st.public.source}</Src>
                      </div>
                      <p>{st.takeaway}</p>
                    </>
                  )}
                  <div className="row gap">
                    <button className="linkish small" onClick={() => setOpenStory(openStory === st.title ? null : st.title)}>
                      {openStory === st.title ? 'Hide evidence' : 'Show evidence'}
                    </button>
                    {st.site && s.byId.has(st.site) && (
                      <button className="linkish small" onClick={() => s.openSite(st.site)}>
                        Open the site
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="digest-cols">
        <section className="card">
          <div className="card-head">
            <h2>Top {callN} to call</h2>
            <div className="row gap">
              <select className="input small" value={lensId} onChange={(e) => setLensId(e.target.value)} aria-label="Call list type">
                {LENSES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
              <select className="input small" value={callN} onChange={(e) => setCallN(Number(e.target.value))} aria-label="How many">
                {[5, 10, 20, 50].map((n) => (
                  <option key={n} value={n}>
                    Top {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="note">{lens.why}. {callPool.length.toLocaleString('en-US')} sites qualify.</p>
          <SiteList items={calls} first={callN} empty="No pipeline site matches this list." meta={(b) => `fit ${b.score} · ${b.play}`} />
        </section>
        <section className="card">
          <h2>New sites {range.noun}</h2>
          <SiteList items={newSites} empty={`No site had its first signal in ${range.span}. Try Month or Quarter.`} meta={(b) => `first signal ${fmtDate(b.first)}`} />
        </section>
        <section className="card">
          <h2>New activity on known sites</h2>
          <SiteList items={active} empty={`No known site had a new signal in ${range.span}.`} meta={(b) => `last signal ${fmtDate(b.last)}`} />
        </section>
        <section className="card">
          <h2>Signals {range.noun}, by type</h2>
          {byType.length ? (
            <div className="bars" role="img" aria-label={`Signals ${range.noun} by type`}>
              {byType.slice(0, 10).map((x) => (
                <div key={x.type} className="bar-row" title={`${x.label}: ${x.n}`}>
                  <span className="bar-name">{x.label}</span>
                  <span className="bar-track">
                    <i style={{ width: `${(100 * x.n) / maxType}%` }} />
                  </span>
                  <span className="bar-val">{x.n}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">No dated signals in {range.span}.</p>
          )}
        </section>
        <section className="card">
          <h2>Risk watch</h2>
          {risks.length ? (
            <MoreList
              items={risks}
              first={6}
              render={(r) => (
                <li key={r.id}>
                  <span className="muted">{fmtDate(r.date)}</span> {r.title} <Src url={r.url} />
                </li>
              )}
            />
          ) : (
            <p className="muted">No opposition, moratorium or denial coverage matched in {range.days < 14 ? 'the last 14 days' : range.span}.</p>
          )}
          {riskSites > 0 && (
            <button className="linkish small more-link" onClick={() => s.showOnMap({ flags: ['risk'] })}>
              {riskSites} pipeline sites carry an opposition, moratorium or pause record. Show them on the map
            </button>
          )}
        </section>
        <section className="card">
          <h2>Where builders are hiring</h2>
          {hiring.length ? (
            <MoreList
              items={hiring}
              first={6}
              render={(h) => (
                <li key={h.id}>
                  <strong>{h.employer}</strong> has {h.roles} open site role{h.roles === 1 ? '' : 's'} in {[h.city, h.st].filter(Boolean).join(', ')}
                  {h.examples ? <span className="muted"> ({h.examples.split('; ').slice(0, 2).join(', ')})</span> : null} <Src url={h.url} />
                </li>
              )}
            />
          ) : (
            <p className="muted">No open site roles found on the job boards read in this period.</p>
          )}
          <p className="muted small">Read from public company job boards. A contractor staffing a town often comes before the permit that names it.</p>
        </section>
        <section className="card">
          <h2>Changes since the last refresh</h2>
          {s.changes.length ? (
            <ul className="changes">
              {s.changes.slice(0, 12).map((c, i) => (
                <li key={i}>
                  <button className="linkish" onClick={() => s.openSite(c.site)}>
                    {c.name}
                  </button>{' '}
                  <span className="muted">
                    {c.kind === 'new_site' ? 'appeared' : c.kind === 'stage' ? `moved from ${STAGE_LABEL[c.from as DStage] ?? c.from} to ${STAGE_LABEL[c.to as DStage] ?? c.to}` : c.kind === 'mw' ? `size changed to ${fmtMW(c.to)}` : `gained ${c.n} signal${c.n === 1 ? '' : 's'}`} · {fmtDate(c.at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nothing has changed between refreshes yet. Differences appear here after the next run.</p>
          )}
        </section>
      </div>

      <section className="card watches">
        <h2>Your watches</h2>
        <p className="note">A watch is a saved filter. Each refresh, anything that matches and has a new signal shows up here. Watches are stored in this browser.</p>
        <div className="watch-form">
          <select className="input" value={form.st} onChange={(e) => setForm({ ...form, st: e.target.value, county: '' })} aria-label="State">
            <option value="">Any state</option>
            {states.map((x) => (
              <option key={x} value={x}>
                {s.meta?.states[x] ?? x}
              </option>
            ))}
          </select>
          <select className="input" value={form.county} onChange={(e) => setForm({ ...form, county: e.target.value })} disabled={!form.st} aria-label="County">
            <option value="">Any county</option>
            {counties.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          <select className="input" value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} aria-label="Owner">
            <option value="">Any owner</option>
            {owners.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          <select className="input" value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as any })} aria-label="Stage">
            <option value="">Any stage</option>
            {STAGE_ORDER.map((x) => (
              <option key={x} value={x}>
                {STAGE_LABEL[x]}
              </option>
            ))}
          </select>
          <button
            className="btn primary"
            disabled={!form.st && !form.owner && !form.stage}
            onClick={() => {
              const label = [form.owner, form.county ? `${form.county} County` : null, form.st ? (s.meta?.states[form.st] ?? form.st) : null, form.stage ? STAGE_LABEL[form.stage] : null].filter(Boolean).join(' · ');
              s.addWatch({ label, st: form.st || undefined, county: form.county || undefined, owner: form.owner || undefined, stage: form.stage || undefined });
              setForm({ st: '', county: '', owner: '', stage: '' });
            }}
          >
            Add watch
          </button>
        </div>
        {watchHits.length ? (
          <ul className="watchlist">
            {watchHits.map(({ w, total, fresh, month }) => (
              <li key={w.id}>
                <div className="row between">
                  <div>
                    <b>{w.label}</b> <span className="muted">· {total} site{total === 1 ? '' : 's'} match</span>
                  </div>
                  <button className="linkish small" onClick={() => s.removeWatch(w.id)}>
                    Remove
                  </button>
                </div>
                {fresh.length ? (
                  <ul className="watch-hits">
                    {fresh.slice(0, 6).map((x) => (
                      <li key={x.id}>
                        <span className="newdot" />
                        <button className="linkish" onClick={() => s.openSite(x.id)}>
                          {x.name}
                        </button>{' '}
                        <span className="muted">new signal {fmtDate(x.last)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="muted small">Nothing new this week{month.length ? `; ${month.length} with activity in the last 30 days` : ''}.</div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No watches yet. Add one above, or use the Watch buttons on any site.</p>
        )}
      </section>
    </div>
  );
}
