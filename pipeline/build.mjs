// Build: signals → sites → the static JSON the app reads. Also writes the change log,
// the weekly digest and tracker.csv.
import { readdir, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { STORE, OUT, CURATED, REGISTRY } from './lib/paths.mjs';
import { orgOnly, TRUSTED_ROLES } from './lib/orgname.mjs';
import { readJson, writeJson, today, daysBetween, STATES } from './lib/util.mjs';
import { TYPES, makeSignal } from './lib/signal.mjs';
import { loadOrgBook } from './lib/orgs.mjs';
import { loadCounties, saveGeocodeCache, countyByName } from './lib/geo.mjs';
import { resolveSites, RESOLVE } from './resolve.mjs';
import { enrichSite, ownerHabits, nextAction, METHOD, DISPLAY_STAGE } from './enrich.mjs';
import { satKey, SAT } from './satellite.mjs';

const STAGES = [
  { id: 'rumor', code: 'S0', label: 'Rumor', desc: 'Press, codename or company statement only. No filing found yet.' },
  { id: 'land', code: 'S1–S2', label: 'Land & zoning', desc: 'Land bought or optioned, rezoning, environmental review or incentive application.' },
  { id: 'power', code: 'S3', label: 'Power & permits', desc: 'Grid request, air permit, crane filing or stormwater notice. Design is under way.' },
  { id: 'design', code: 'S4', label: 'Design & site plan', desc: 'Site plan or building permit application. The design team is often named here.' },
  { id: 'build', code: 'S5', label: 'Construction', desc: 'Building permit issued, or construction visible on the ground.' },
  { id: 'live', code: 'S6', label: 'Live', desc: 'Operating facility, or the last filing is old enough that it is assumed built.' },
];

async function loadSignals(log) {
  const all = new Map();
  const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  const dir = path.join(STORE, 'signals');
  let files = [];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  } catch { /* first run */ }
  for (const f of files) {
    const j = await readJson(path.join(dir, f));
    for (const s of j?.signals ?? []) {
      if (s.date && (s.date < '1990-01-01' || s.date > tomorrow)) s.date = null; // placeholder dates (0001-01-01) and forecasts are not observation dates
      // The organisations-only gate runs again here, so a rule added later also cleans records stored earlier.
      s.orgs = (s.orgs ?? []).map((o) => (TRUSTED_ROLES.has(o.role) ? o : { ...o, name: orgOnly(o.name) })).filter((o) => o.name);
      all.set(s.id, s);
    }
  }
  // curated signals: documents read and extracted in a working session (no API key in the pipeline)
  let curated = 0;
  try {
    for (const f of (await readdir(path.join(CURATED, 'signals'))).filter((x) => /\.(ya?ml|json)$/.test(x))) {
      const raw = await readFile(path.join(CURATED, 'signals', f), 'utf8');
      const rows = f.endsWith('.json') ? JSON.parse(raw) : YAML.parse(raw);
      for (const r of rows ?? []) {
        try {
          const s = makeSignal(r.source ?? 'curated', r.native_id ?? r.url + '|' + r.title, { ...r, method: r.method ?? 'extracted' });
          s.curated = true;
          all.set(s.id, s);
          curated++;
        } catch (e) {
          log(`curated signal skipped in ${f}: ${e.message}`);
        }
      }
    }
  } catch { /* none yet */ }
  log(`signals loaded: ${all.size} (${curated} curated)`);
  return [...all.values()];
}

async function loadRegistry() {
  const rows = [];
  try {
    for (const f of (await readdir(REGISTRY)).filter((x) => x.endsWith('.yaml'))) {
      try {
        const doc = YAML.parse(await readFile(path.join(REGISTRY, f), 'utf8'));
        const list = Array.isArray(doc) ? doc : (doc?.sources ?? []);
        for (const r of list) if (r?.id && r?.name) rows.push({ ...r, file: f.replace('.yaml', '') });
      } catch (e) {
        console.warn(`registry file ${f} not parsed: ${e.message}`);
      }
    }
  } catch { /* none */ }
  return rows;
}

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  const s = Array.isArray(v) ? v.join('; ') : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function fitScore(fit, w = METHOD.fit_weights) {
  let tot = 0;
  let sum = 0;
  for (const k of Object.keys(w)) {
    tot += w[k];
    sum += w[k] * (fit[k] ?? 0);
  }
  return Math.round((100 * sum) / tot);
}

const inDaysOf = (d, now, n) => !!d && daysBetween(d, now) >= 0 && daysBetween(d, now) <= n;

export async function build(log = console.log) {
  const now = today();
  const generated_at = new Date().toISOString();
  await loadCounties();
  const book = await loadOrgBook();
  const signals = await loadSignals(log);
  const firstSeen = (await readJson(path.join(STORE, 'first_seen.json'), {})) ?? {};
  for (const s of signals) firstSeen[s.id] ??= now;

  const { sites: raw, leads } = await resolveSites(signals, book, log);
  await saveGeocodeCache();
  let sites = raw.map((s) => enrichSite(s, { now }));
  const habits = ownerHabits(sites);
  for (const s of sites) s.action = nextAction(s, habits);
  for (const s of sites) s.score = fitScore(s.fit);
  sites.sort((a, b) => b.score - a.score || (b.mw?.value ?? 0) - (a.mw?.value ?? 0));

  const summaries = (await readJson(path.join(CURATED, 'summaries.json'), {})) ?? {};
  const satStore = (await readJson(path.join(STORE, 'satellite.json'), {})) ?? {};
  const satOf = (s) => (s.loc === 'exact' || s.loc === 'address' ? (satStore[satKey(s.lat, s.lon)] ?? null) : null);

  // ---- sites.json (map + tracker rows) ------------------------------------------
  const names = (arr) => [...new Set(arr.map((o) => o.name))];
  const rows = sites.map((s) => ({
    id: s.id,
    name: s.name,
    lat: s.lat,
    lon: s.lon,
    loc: s.loc,
    st: s.state,
    county: s.county,
    city: s.city,
    fips: s.fips,
    stage: s.stage,
    ds: s.dstage,
    inferred: s.stage_inferred || undefined,
    exp: s.expansion || undefined,
    mw: s.mw?.value ?? null,
    mwm: s.mw?.method ?? null,
    mwc: s.mw?.confidence ?? null,
    owner: s.primary?.name ?? null,
    owner_id: s.primary?.org ?? null,
    owner_type: s.primary?.type ?? null,
    tenant: names(s.tenant)[0] ?? s.facts.tenant_hint?.value ?? null,
    design: names(s.design),
    gc: names(s.gc),
    first: s.first,
    first_off: s.first_official,
    announce: s.announce,
    lead: s.lead,
    unann: s.unannounced || undefined,
    last: s.last,
    nsig: s.signals.length,
    nsrc: s.n_sources,
    srcs: [...new Set(s.signals.map((x) => x.source))],
    conf: s.confidence,
    ai: s.ai || undefined,
    partner: names(s.ties),
    // direct: a named Cadence customer or partner is on the site. indirect: only a fellow member of NVIDIA's ecosystem is.
    tk: s.ties.length ? (s.ties.some((o) => o.tie !== 'dsx_ecosystem') ? 'direct' : 'indirect') : undefined,
    risk: s.risk.length ? true : undefined,
    new7: s.new7 || undefined,
    new30: s.new30 || undefined,
    fit: s.fit,
    play: s.action.play,
    sat: satOf(s)?.score ?? undefined,
  }));
  await writeJson(path.join(OUT, 'sites.json'), rows);

  // ---- detail shards ---------------------------------------------------------------
  await rm(path.join(OUT, 'detail'), { recursive: true, force: true });
  const shards = {};
  for (const s of sites) {
    const st = s.state ?? 'US';
    (shards[st] ??= {})[s.id] = {
      address: s.address,
      stage_basis: s.stage_basis,
      mw: s.mw,
      facts: s.facts,
      first_signal: s.first_signal,
      first_official_signal: s.first_official_signal,
      announce_signal: s.announce_signal,
      orgs: s.orgs.map((o) => ({ role: o.role, org: o.org, name: o.name, type: o.type, known: o.known, filed_as: o.filed_as, tie: o.tie, tie_source: o.tie_source, signals: o.signals, official: o.official })),
      action: s.action,
      risk: s.risk,
      summary: summaries[s.id] ?? null,
      sat: satOf(s),
      signals: s.signals.map((x) => ({ id: x.id, source: x.source, type: x.type, date: x.date, title: x.title, url: x.url, orgs: x.orgs, facts: x.facts, method: x.method, curated: x.curated || undefined, seen: firstSeen[x.id] })),
    };
  }
  for (const [st, obj] of Object.entries(shards)) await writeJson(path.join(OUT, 'detail', `${st}.json`), obj);

  // ---- stakeholder directory ----------------------------------------------------------
  const dir = new Map();
  for (const s of sites) {
    for (const o of s.orgs) {
      if (!dir.has(o.org)) dir.set(o.org, { id: o.org, name: o.name, type: o.type, known: o.known, tie: o.tie, roles: {}, sites: 0, pipeline_sites: 0, pipeline_mw: 0, states: {}, top: [], at: [] });
      const d = dir.get(o.org);
      d.roles[o.role] = (d.roles[o.role] ?? 0) + 1;
      d.at.push([s.id, o.role]);
      d.sites++;
      if (s.stage !== 'S6') {
        d.pipeline_sites++;
        d.pipeline_mw += s.mw?.value ?? 0;
        d.top.push([s.id, s.name, s.mw?.value ?? 0, s.state]);
      }
      if (s.state) d.states[s.state] = (d.states[s.state] ?? 0) + 1;
    }
  }
  const orgs = [...dir.values()]
    .filter((d) => d.known || d.sites >= 2 || ['architect', 'mep_engineer', 'civil_engineer', 'engineer', 'contractor'].some((r) => d.roles[r]))
    .map((d) => ({ ...d, pipeline_mw: Math.round(d.pipeline_mw), top: d.top.sort((a, b) => b[2] - a[2]).slice(0, 8) }))
    .sort((a, b) => b.pipeline_sites - a.pipeline_sites || b.sites - a.sites);
  await writeJson(path.join(OUT, 'orgs.json'), orgs);

  // ---- feed (latest dated signals) ---------------------------------------------------
  const feed = [];
  for (const s of sites) for (const x of s.signals) if (x.date && x.date <= now && x.type !== 'osm_existing' && x.type !== 'peering_facility' && x.type !== 'facility_registry')
    feed.push({ id: x.id, date: x.date, type: x.type, source: x.source, title: x.title, url: x.url, site: s.id, site_name: s.name, st: s.state, ds: s.dstage });
  // An unnamed grid request with no county (a utility's state-wide pipeline list) is counted on the Sources page but kept out of the
  // activity feed: one quarterly report would otherwise add a hundred same-day items.
  for (const x of leads) if (x.date && x.date <= now && !(x.facts?.grid_only && !x.county)) feed.push({ id: x.id, date: x.date, type: x.type, source: x.source, title: x.title, url: x.url, site: null, site_name: null, st: x.state, county: x.county ?? undefined, ds: null });
  feed.sort((a, b) => b.date.localeCompare(a.date));
  await writeJson(path.join(OUT, 'feed.json'), feed.slice(0, 1500));

  // ---- power demand by county: grid requests where the end customer is not named --------
  const power = new Map();
  for (const x of leads) {
    if (x.type !== 'large_load' || !x.facts.grid_only) continue;
    const c = countyByName(x.state, x.county);
    if (!c) continue;
    if (!power.has(c.fips)) power.set(c.fips, { fips: c.fips, st: c.state, county: c.name, lat: +c.cy.toFixed(4), lon: +c.cx.toFixed(4), mw: 0, dc_mw: 0, n: 0, last: null, new30: 0, items: [] });
    const g = power.get(c.fips);
    const mw = x.facts.mw ?? 0;
    g.mw += mw;
    if (/data center/i.test(x.facts.end_use ?? '')) g.dc_mw += mw;
    g.n++;
    if (x.date && (!g.last || x.date > g.last)) g.last = x.date;
    if (inDaysOf(x.date, now, 30)) g.new30++;
    g.items.push({ id: x.id, date: x.date, title: x.title, url: x.url, source: x.source, mw: x.facts.mw ?? null, name: x.facts.site_name ?? null, utility: x.facts.utility ?? null, poi: x.facts.poi ?? null, status: x.facts.status ?? null, in_service: x.facts.in_service ?? null, end_use: x.facts.end_use ?? null, ref: x.facts.permit_no ?? null, quote: x.facts.quote ?? null });
  }
  const powerRows = [...power.values()].map((g) => ({ ...g, mw: Math.round(g.mw), dc_mw: Math.round(g.dc_mw), items: g.items.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')) })).sort((a, b) => b.mw - a.mw);
  await writeJson(path.join(OUT, 'power.json'), powerRows);

  // ---- change log (what the pipeline itself saw change between runs) ------------------
  const prev = await readJson(path.join(STORE, 'prev_sites.json'), null);
  let changes = (await readJson(path.join(STORE, 'changes.json'), [])) ?? [];
  if (prev) {
    const fresh = [];
    for (const r of rows) {
      const p = prev[r.id];
      if (!p) fresh.push({ at: generated_at, kind: 'new_site', site: r.id, name: r.name, st: r.st, to: r.ds });
      else {
        if (p.ds !== r.ds) fresh.push({ at: generated_at, kind: 'stage', site: r.id, name: r.name, st: r.st, from: p.ds, to: r.ds });
        if (r.nsig > p.nsig) fresh.push({ at: generated_at, kind: 'new_signal', site: r.id, name: r.name, st: r.st, n: r.nsig - p.nsig });
        if ((p.mw ?? null) !== (r.mw ?? null) && r.mw) fresh.push({ at: generated_at, kind: 'mw', site: r.id, name: r.name, st: r.st, from: p.mw, to: r.mw });
      }
    }
    if (fresh.length < 400) changes = fresh.concat(changes).slice(0, 1500); // a bigger jump is a method change, not news
    else log(`change log: ${fresh.length} differences skipped (looks like a connector or method change, not real-world events)`);
  }
  await writeJson(path.join(STORE, 'changes.json'), changes);
  await writeJson(path.join(STORE, 'prev_sites.json'), Object.fromEntries(rows.map((r) => [r.id, { ds: r.ds, nsig: r.nsig, mw: r.mw }])));
  await writeJson(path.join(STORE, 'first_seen.json'), firstSeen);
  await writeJson(path.join(OUT, 'changes.json'), changes.slice(0, 400));

  // ---- weekly digest -------------------------------------------------------------------
  const inDays = (d, n) => d && daysBetween(d, now) >= 0 && daysBetween(d, now) <= n;
  const pipelineRows = rows.filter((r) => r.ds !== 'live');
  const brief = (r) => ({ id: r.id, name: r.name, st: r.st, county: r.county, ds: r.ds, mw: r.mw, mwm: r.mwm, owner: r.owner, first: r.first, last: r.last, score: fitScore(r.fit), play: r.play });
  const sigsThisWeek = feed.filter((f) => inDays(f.date, 7));
  const digest = {
    week_ending: now,
    counts: {
      pipeline_sites: pipelineRows.length,
      live_sites: rows.length - pipelineRows.length,
      pipeline_mw_stated: Math.round(pipelineRows.filter((r) => ['stated', 'utility_request'].includes(r.mwm)).reduce((a, r) => a + r.mw, 0)),
      pipeline_mw_announced: Math.round(pipelineRows.filter((r) => r.mwm === 'announced').reduce((a, r) => a + r.mw, 0)),
      pipeline_mw_estimated: Math.round(pipelineRows.filter((r) => r.mw && ['gensets', 'sqft'].includes(r.mwm)).reduce((a, r) => a + r.mw, 0)),
      signals_7d: sigsThisWeek.length,
      signals_30d: feed.filter((f) => inDays(f.date, 30)).length,
      unannounced: pipelineRows.filter((r) => r.unann).length,
    },
    new_sites: pipelineRows.filter((r) => inDays(r.first, 7)).map(brief).slice(0, 40),
    active_sites: pipelineRows.filter((r) => r.new7 && !inDays(r.first, 7)).map(brief).slice(0, 40),
    top_calls: pipelineRows.slice().sort((a, b) => fitScore(b.fit) - fitScore(a.fit)).filter((r) => r.new30).slice(0, 5).map(brief),
    risks: feed.filter((f) => inDays(f.date, 14) && /moratorium|opposition|oppos|lawsuit|denied|reject|withdraw|paused|cancel|protest|ban\b/i.test(f.title)).slice(0, 15),
    by_type_7d: Object.entries(sigsThisWeek.reduce((m, f) => ((m[f.type] = (m[f.type] ?? 0) + 1), m), {})).map(([type, n]) => ({ type, label: TYPES[type].label, n })).sort((a, b) => b.n - a.n),
    stage_changes: changes.filter((c) => c.kind === 'stage' && inDays(c.at.slice(0, 10), 7)).slice(0, 30),
    // where builders and operators are staffing up: a contractor hiring site roles in a town is an early build signal
    hiring: [...sites.flatMap((s) => s.signals), ...leads]
      .filter((x) => x.type === 'job_posting' && x.facts.roles)
      .map((x) => ({ id: x.id, employer: x.facts.employer ?? x.orgs[0]?.name ?? null, role: x.facts.employer_role ?? null, city: x.city ?? null, st: x.state ?? null, roles: x.facts.roles, examples: x.facts.examples ?? null, url: x.url, date: x.date }))
      .sort((a, b) => b.roles - a.roles)
      .slice(0, 12),
  };
  await writeJson(path.join(OUT, 'digest.json'), digest);

  // ---- lead-time stories: curated and checked by hand, never auto-published ------------
  let stories = [];
  try {
    stories = YAML.parse(await readFile(path.join(CURATED, 'stories.yaml'), 'utf8')) ?? [];
  } catch { /* none yet */ }
  await writeJson(path.join(OUT, 'stories.json'), stories);
  const leadCandidates = rows.filter((r) => r.lead && r.lead > 30).sort((a, b) => b.lead - a.lead).slice(0, 40).map((r) => ({ id: r.id, name: r.name, st: r.st, first_off: r.first_off, announce: r.announce, lead: r.lead }));
  await writeJson(path.join(STORE, 'lead_candidates.json'), leadCandidates, true);

  // ---- sources: registry + connector health -----------------------------------------------
  const registry = await loadRegistry();
  const health = (await readJson(path.join(STORE, 'health.json'), {})) ?? {};
  const perSource = signals.reduce((m, s) => ((m[s.source] = (m[s.source] ?? 0) + 1), m), {});
  await writeJson(path.join(OUT, 'sources.json'), {
    connectors: Object.values(health).map((h) => ({ ...h, signals_in_build: perSource[h.id] ?? 0 })),
    registry: registry.map((r) => ({
      id: r.id, name: r.name, publisher: r.publisher ?? null, category: r.category ?? r.file, state: r.state ?? null, url: r.url ?? null,
      access: r.access ?? null, auth: r.auth ?? null, geography: r.geography ?? r.state ?? null, cadence: r.refresh_cadence ?? null,
      signal: r.lead_time_signal ?? null, license: r.license_terms ?? null, verified: r.verified === true, note: r.verified_note ?? null,
      tier: r.tier ?? null, trust: r.trust ?? null, novelty: r.novelty ?? null, file: r.file,
    })),
  });

  // ---- meta ------------------------------------------------------------------------------
  const lead = rows.filter((r) => r.lead > 0).map((r) => r.lead).sort((a, b) => a - b);
  await writeJson(path.join(OUT, 'meta.json'), {
    generated_at,
    today: now,
    counts: { sites: rows.length, pipeline: pipelineRows.length, signals: signals.length, leads: leads.length, power_requests: powerRows.reduce((a, g) => a + g.n, 0), power_request_mw: powerRows.reduce((a, g) => a + g.mw, 0), power_counties: powerRows.length, orgs: orgs.length, sources_catalogued: registry.length, sources_verified: registry.filter((r) => r.verified === true).length, connectors: Object.keys(health).length, states: new Set(rows.map((r) => r.st)).size, median_lead_days: lead.length ? lead[Math.floor(lead.length / 2)] : null, lead_n: lead.length },
    stages: STAGES,
    display_stage: DISPLAY_STAGE,
    types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, { label: v.label, stage: v.stage, official: v.official }])),
    method: { resolve: RESOLVE, enrich: METHOD },
    states: STATES,
  });

  // ---- tracker.csv ----------------------------------------------------------------------------
  const cols = ['id', 'name', 'state', 'county', 'city', 'stage', 'stage_label', 'mw', 'mw_method', 'mw_confidence', 'owner', 'tenant', 'design_firms', 'general_contractor', 'first_signal', 'first_official_filing', 'first_press', 'lead_time_days', 'last_signal', 'signals', 'sources', 'confidence', 'cadence_ties', 'fit_score', 'play', 'lat', 'lon', 'location_precision'];
  const label = Object.fromEntries(STAGES.map((s) => [s.id, s.label]));
  const lines = [cols.join(',')];
  for (const r of rows) {
    lines.push([r.id, r.name, r.st, r.county, r.city, r.stage, label[r.ds], r.mw, r.mwm, r.mwc, r.owner, r.tenant, r.design, r.gc, r.first, r.first_off, r.announce, r.lead, r.last, r.nsig, r.srcs, r.conf, r.partner, fitScore(r.fit), r.play, r.lat, r.lon, r.loc].map(csvCell).join(','));
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, 'tracker.csv'), lines.join('\n'));

  log(`build done: ${rows.length} sites (${pipelineRows.length} in pipeline), ${signals.length} signals, ${orgs.length} organisations`);
  return { sites: rows.length, pipeline: pipelineRows.length, signals: signals.length };
}
