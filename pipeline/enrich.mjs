// Enrichment: stage, MW (with method), dates and lead time, flags, confidence,
// Cadence-fit features, next best action. Every derived value states how it was derived.
import { TYPES } from './lib/signal.mjs';
import { daysBetween, today } from './lib/util.mjs';

export const METHOD = {
  live_after_months: { S3: 36, S4: 36, S5: 30 }, // pipeline evidence older than this with nothing newer → inferred live
  recent_months: 36,
  lead_max_days: 1095, // a longer gap usually means an older permit on the same land, not early warning of this project
  genset_default_kw: 2500, // used only when a permit gives a generator count but no rating
  genset_to_facility: 0.75, // generator nameplate → facility MW (allows ~N+1 redundancy)
  watts_per_gross_sqft: 120, // building area → facility MW when nothing better exists
  // how much each kind of public Cadence tie counts in the fit score: a named software user counts in full,
  // a customer statement a little less, a research or equipment partnership about half
  tie_weight: { design_firm_user: 1, customer: 0.8, equipment_partner: 0.7, channel: 0.6, technology_partner: 0.5, dsx_ecosystem: 0.35 },
  unannounced_max_months: 18, // an older first record is not called "no press matched": coverage very likely exists
  operating_quiet_months: 12, // a site with an operating permit and no newer pipeline filing is treated as live
  indirect_tie_score: 0.35, // share of the partner score for an organisation tied to Cadence only through the NVIDIA ecosystem
  fit_weights: { stage: 30, size: 20, ai: 15, partner: 15, fresh: 10, open_door: 5, confidence: 5 },
};

const ORDER = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6'];
const rank = (s) => ORDER.indexOf(s);
export const DISPLAY_STAGE = { S0: 'rumor', S1: 'land', S2: 'land', S3: 'power', S4: 'design', S5: 'build', S6: 'live' };

const PRESS = new Set(['news', 'press_release']);
const DESIGN_ROLES = new Set(['architect', 'mep_engineer', 'civil_engineer', 'engineer']);
const RISK_RE = /\b(moratorium|opposition|oppose[ds]?|lawsuit|sue[ds]?|denied|rejects?|rejected|withdrawn?|withdraws|paused?|cancel(l)?ed|protest|petition|ban)\b/i;
const AI_RE = /\b(AI|artificial intelligence|GPU|NVIDIA|liquid[- ]cool|direct[- ]to[- ]chip|immersion|high[- ]density|hyperscale|supercomput|training cluster|Stargate|gigawatt)\b/i;

const monthsAgo = (date, now) => (Date.parse(now) - Date.parse(date)) / (30.44 * 86400e3);
const sigStage = (s) => s.stage ?? s.facts.stage ?? TYPES[s.type].stage ?? null;

const NEWS_URL = /datacenterdynamics|bisnow|bizjournals|datacenterknowledge|datacenterfrontier|reuters|bloomberg|cnbc|wsj\.com|nytimes|apnews|businesswire|prnewswire|globenewswire|\/\/news\.|\/news\/|press-release|newsroom/i;
const TRADE_RE = /\b(crane|rigging|steel erectors?|erectors|ready ?mix|concrete|fuels?|excavat\w+|paving|mechanical|plumbing|construction|constructors|builders|contracting|architects?|engineering|engineers|surveying|consultants)\b/i;

export function enrichSite(site, ctx) {
  const now = ctx.now ?? today();
  const sigs = site.signals;
  const dated = sigs.filter((s) => s.date && s.date <= now);

  // ---- stage ---------------------------------------------------------------
  const live = sigs.some((s) => sigStage(s) === 'S6');
  const pipe = sigs.filter((s) => sigStage(s) && sigStage(s) !== 'S6');
  const recentPipe = pipe.filter((s) => !s.date || monthsAgo(s.date, now) <= METHOD.recent_months);
  let stage = 'S6';
  let stage_basis = null;
  let stage_inferred = false;
  if (recentPipe.length) {
    const top = recentPipe.reduce((a, b) => (rank(sigStage(b)) > rank(sigStage(a)) ? b : a));
    const topStage = sigStage(top);
    const limit = METHOD.live_after_months[topStage];
    const newest = dated.length ? dated[dated.length - 1].date : null;
    if (live && rank(topStage) <= rank('S0')) {
      stage = 'S6';
      stage_basis = sigs.find((s) => sigStage(s) === 'S6').id;
    } else if (limit && top.date && newest && monthsAgo(newest, now) > limit) {
      stage = 'S6';
      stage_inferred = true;
      stage_basis = top.id;
    } else {
      stage = topStage;
      stage_basis = top.id;
    }
  } else if (pipe.length && !live) {
    stage = 'S6';
    stage_inferred = true;
    stage_basis = pipe[pipe.length - 1].id;
  } else if (live) {
    stage_basis = sigs.find((s) => sigStage(s) === 'S6').id;
  }
  // an air or generator permit marked operating, with no pipeline filing in the last year, means the building is running
  const operating = sigs.some((s) => s.facts.status === 'operating');
  const newestPipe = pipe.filter((s) => s.date).map((s) => s.date).sort().pop();
  if (stage !== 'S6' && operating && (!newestPipe || monthsAgo(newestPipe, now) > METHOD.operating_quiet_months)) {
    stage = 'S6';
    stage_inferred = true;
  }
  const expansion = live && stage !== 'S6';

  // ---- facts with provenance -------------------------------------------------
  const pick = (key, better = (a, b) => a > b) => {
    let best = null;
    for (const s of sigs) {
      const v = s.facts[key];
      if (v === undefined || v === null) continue;
      const off = TYPES[s.type].official ? 1 : 0;
      if (!best || off > best.off || (off === best.off && better(v, best.value))) best = { value: v, signal: s.id, off, method: s.method };
    }
    return best && { value: best.value, signal: best.signal, method: best.method };
  };
  const facts = {};
  for (const k of ['generators', 'generator_kw', 'sqft', 'acres', 'cost_usd', 'buildings', 'height_ft']) {
    const p = pick(k);
    if (p) facts[k] = p;
  }
  for (const k of ['cooling', 'power_path', 'tenant_hint', 'utility', 'substation', 'iso']) {
    const p = pick(k, () => false);
    if (p) facts[k] = p;
  }

  // ---- MW --------------------------------------------------------------------
  let mw = null;
  const stated = pick('mw');
  if (stated) {
    const s = sigs.find((x) => x.id === stated.signal);
    mw = { value: Math.round(stated.value * 10) / 10, method: s.facts.mw_basis === 'utility_request' ? 'utility_request' : TYPES[s.type].official ? 'stated' : 'announced', confidence: TYPES[s.type].official ? 'high' : 'medium', signal: stated.signal, note: s.facts.mw_basis ?? null };
  } else {
    // generator-based: best single filing (permits are often amended, so never sum across filings)
    let best = null;
    for (const s of sigs) {
      const n = s.facts.generators;
      if (!n) continue;
      const kw = s.facts.generator_kw ?? METHOD.genset_default_kw;
      const total = (n * kw) / 1000;
      if (!best || total > best.total) best = { total, signal: s.id, rated: !!s.facts.generator_kw, n, kw };
    }
    if (best) {
      mw = {
        value: Math.round(best.total * METHOD.genset_to_facility),
        method: 'gensets',
        confidence: best.rated ? 'medium' : 'low',
        signal: best.signal,
        note: `${best.n} generators × ${best.kw} kW${best.rated ? '' : ' (assumed rating)'} × ${METHOD.genset_to_facility}`,
      };
    } else if (facts.sqft) {
      mw = {
        value: Math.max(1, Math.round((facts.sqft.value * METHOD.watts_per_gross_sqft) / 1e6)),
        method: 'sqft',
        confidence: 'low',
        signal: facts.sqft.signal,
        note: `${facts.sqft.value.toLocaleString('en-US')} sq ft × ${METHOD.watts_per_gross_sqft} W`,
      };
    }
  }

  // ---- dates & lead time -------------------------------------------------------
  const firstAny = dated[0] ?? null;
  const firstOfficial = dated.find((s) => TYPES[s.type].official && sigStage(s) !== 'S6') ?? null;
  const firstPress = dated.find((s) => PRESS.has(s.type)) ?? null;
  const last = dated.length ? dated[dated.length - 1] : null;
  let lead = null;
  if (firstOfficial && firstPress && firstOfficial.date < firstPress.date) {
    const gap = daysBetween(firstOfficial.date, firstPress.date);
    if (gap <= METHOD.lead_max_days) lead = gap;
  }
  // "No press matched" is only claimed when nothing on the site comes from the press or from a tracker built on press
  // reports, and the first record is recent. It still means no match was found, not that no coverage exists.
  const publicly = sigs.some((s) => PRESS.has(s.type) || s.type === 'tracker_dataset' || s.type === 'partner_project' || s.facts.opposition || NEWS_URL.test(s.url ?? ''));
  const unannounced = !!firstOfficial && !firstPress && !publicly && stage !== 'S6' && !!firstAny && monthsAgo(firstAny.date, now) <= METHOD.unannounced_max_months;

  // ---- organisations ------------------------------------------------------------
  const byRole = (roles) => site.orgs.filter((o) => roles.includes(o.role));
  const owners = byRole(['owner']);
  const developer = byRole(['developer']);
  const tenant = byRole(['tenant']);
  const design = site.orgs.filter((o) => DESIGN_ROLES.has(o.role));
  const gc = byRole(['contractor']);
  const applicants = byRole(['applicant']);
  // a crane, steel, concrete, fuel, design or building firm named as "owner" on a permit is the filer, not the owner
  const BUILDER_TYPES = ['architect', 'engineer', 'mep_engineer', 'civil_engineer', 'contractor'];
  const realOwners = owners.filter((o) => (o.known ? !BUILDER_TYPES.includes(o.type) : !TRADE_RE.test(o.name)));
  const primary = realOwners.find((o) => o.known) ?? realOwners[0] ?? developer[0] ?? applicants.find((o) => !DESIGN_ROLES.has(o.role)) ?? null;
  const ties = site.orgs.filter((o) => o.tie && o.tie !== 'competitor');
  const competitor = site.orgs.filter((o) => o.tie === 'competitor');

  // ---- flags ----------------------------------------------------------------------
  const text = sigs.map((s) => `${s.title} ${s.facts.quote ?? ''}`).join(' ');
  const identType = site.ident?.type ?? null;
  const ai = identType === 'neocloud' || !!facts.tenant_hint || facts.cooling?.value === 'liquid' || AI_RE.test(text);
  const riskSigs = sigs.filter((s) => (PRESS.has(s.type) && RISK_RE.test(s.title)) || s.facts.opposition);
  const risk = riskSigs.map((s) => s.id);
  const opposed = riskSigs.find((s) => s.facts.opposition);
  const riskNote = opposed
    ? `${opposed.facts.opposition} recorded by ${opposed.source === 'fractracker' ? 'the FracTracker tracker' : opposed.source}`
    : riskSigs.length
      ? `recent coverage reports pushback: "${riskSigs[riskSigs.length - 1].title.slice(0, 110)}"`
      : null;
  const new7 = dated.some((s) => daysBetween(s.date, now) <= 7);
  const new30 = dated.some((s) => daysBetween(s.date, now) <= 30);
  const sources = new Set(sigs.map((s) => s.source));
  const official = sigs.some((s) => TYPES[s.type].official);
  let confidence = 'low';
  if (official && primary && site.loc !== 'county' && site.loc !== 'city') confidence = 'high';
  else if (official || sources.size >= 2) confidence = 'medium';

  // ---- fit features (0..1); weights are applied in the app so the team can edit them ----
  // a moratorium, denial, withdrawal or cancellation on record means the project is stalled: it stays listed but ranks low
  const stalled = riskSigs.some((x) => /moratori|cancel|withdr[ae]w|denied|rejected|halted|scrapped|abandon/i.test(`${x.title} ${x.facts.opposition ?? ''}`));
  const stageScore = { S0: 0.5, S1: 0.85, S2: 0.9, S3: 1, S4: 1, S5: 0.45, S6: 0.12 }[stage] * (stalled ? 0.3 : 1);
  const sizeScore = !mw ? 0.4 : mw.value >= 200 ? 1 : mw.value >= 50 ? 0.8 : mw.value >= 10 ? 0.5 : 0.2;
  const aiScore = ai ? 1 : identType === 'hyperscaler' ? 0.6 : 0.3;
  // a named Cadence customer or partner counts in full; an organisation that only sits in the same
  // NVIDIA reference-design ecosystem is a weaker door, so it counts for less
  const partnerScore = ties.reduce((m, o) => Math.max(m, METHOD.tie_weight[o.tie] ?? 0.5), 0);
  const age = last ? daysBetween(last.date, now) : 9999;
  const freshScore = age <= 30 ? 1 : age <= 90 ? 0.7 : age <= 180 ? 0.4 : age <= 365 ? 0.1 : 0;
  const openScore = design.length === 0 ? 1 : design.some((o) => o.tie) ? 1 : 0.6;
  const confScore = { high: 1, medium: 0.6, low: 0.3 }[confidence];
  const fit = { stage: stageScore, size: sizeScore, ai: aiScore, partner: partnerScore, fresh: freshScore, open_door: openScore, confidence: confScore };

  const name =
    site.site_name ??
    (primary ? `${primary.name}${site.city || site.county ? ' · ' + (site.city ?? site.county + ' County') : ''}` : null) ??
    site.anchor?.title ??
    sigs[0].title;

  return {
    ...site,
    name: name.slice(0, 90),
    stage,
    dstage: DISPLAY_STAGE[stage],
    stage_basis,
    stage_inferred,
    expansion,
    mw,
    facts,
    first: firstAny?.date ?? null,
    first_signal: firstAny?.id ?? null,
    first_official: firstOfficial?.date ?? null,
    first_official_signal: firstOfficial?.id ?? null,
    announce: firstPress?.date ?? null,
    announce_signal: firstPress?.id ?? null,
    lead,
    unannounced,
    last: last?.date ?? null,
    primary,
    owners,
    developer,
    tenant,
    design,
    gc,
    ties,
    competitor,
    ai,
    risk,
    risk_note: riskNote,
    new7,
    new30,
    confidence,
    n_sources: sources.size,
    fit,
  };
}

/** Cross-site knowledge: which design firms and contractors each owner has used elsewhere in our data. */
export function ownerHabits(sites) {
  const habits = new Map(); // ownerId → Map(firmId → {name, role, sites:Set})
  for (const s of sites) {
    if (!s.primary?.known) continue;
    for (const o of [...s.design, ...s.gc]) {
      if (!habits.has(s.primary.org)) habits.set(s.primary.org, new Map());
      const m = habits.get(s.primary.org);
      if (!m.has(o.org)) m.set(o.org, { org: o.org, name: o.name, role: o.role, sites: new Set() });
      m.get(o.org).sites.add(s.id);
    }
  }
  return habits;
}

const ROLE_LABEL = { architect: 'architect', mep_engineer: 'MEP engineer', civil_engineer: 'civil engineer', engineer: 'engineer', contractor: 'general contractor' };

export function nextAction(site, habits) {
  const owner = site.primary?.name ?? 'the owner';
  const usual = site.primary?.known
    ? [...(habits.get(site.primary.org)?.values() ?? [])]
        .filter((h) => !h.sites.has(site.id) || h.sites.size > 1)
        .map((h) => ({ ...h, n: [...h.sites].filter((id) => id !== site.id).length }))
        .filter((h) => h.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 3)
    : [];
  const steps = [];
  let play;
  const early = ['S1', 'S2', 'S3'].includes(site.stage);
  if (site.stage === 'S6' && !site.expansion) {
    play = 'Operations twin';
    steps.push(`Site is live. Position Reality DC Insight (operations twin) with ${owner}'s facility operations team.`);
  } else if (site.stage === 'S5') {
    play = 'Late design + operations twin';
    steps.push(`Construction is under way. Offer commissioning-stage validation now and the operations twin for handover.`);
    if (site.gc.length) steps.push(`General contractor on record: ${site.gc.map((o) => o.name).join(', ')}.`);
  } else if (site.design.length) {
    play = 'Reach the design team';
    steps.push(`Design team is on public record: ${site.design.map((o) => `${o.name} (${ROLE_LABEL[o.role] ?? o.role})`).join(', ')}. Design is in progress at this stage, so this is the window for Reality DC Design.`);
  } else if (early || site.stage === 'S4' || site.stage === 'S0') {
    play = 'Find the design team early';
    if (usual.length) {
      steps.push(`No design firm is on record for this site yet. On ${owner}'s other tracked sites the filings name ${usual.map((u) => `${u.name} (${ROLE_LABEL[u.role] ?? u.role}, ${u.n} site${u.n > 1 ? 's' : ''})`).join(', ')}. Start with them.`);
    } else {
      steps.push(`No design firm is on record yet. Ask ${owner}'s design-standards or engineering lead who is engineering this site.`);
    }
  }
  if (site.ai && site.stage !== 'S6') steps.push('AI / high-density signals present: lead with liquid-cooling and high-density airflow simulation, and bring a technical account executive.');
  const direct = site.ties.filter((o) => o.tie !== 'dsx_ecosystem');
  const indirect = site.ties.filter((o) => o.tie === 'dsx_ecosystem');
  if (direct.length) steps.push(`Cadence tie on this site: ${direct.map((o) => `${o.name} (${o.tie.replace(/_/g, ' ')})`).join(', ')}. Use the existing relationship for an introduction.`);
  if (indirect.length) steps.push(`${indirect.map((o) => o.name).join(', ')} ${indirect.length > 1 ? 'are' : 'is'} in the same NVIDIA reference-design ecosystem as Cadence. That is a shared-ecosystem talking point, not an existing Cadence relationship.`);
  if (site.risk_note && site.stage !== 'S6') steps.push(`Risk: ${site.risk_note}. Check the project is still moving before investing time.`);
  if (site.competitor.length) steps.push(`Competing tool vendor on record: ${site.competitor.map((o) => o.name).join(', ')}.`);
  if (site.expansion) steps.push('Existing campus with new filings: treat as an expansion play with the current site team.');
  if (site.unannounced) steps.push('No press coverage matched yet: check for coverage before saying it is unannounced.');
  return { play: play ?? 'Watch', steps, usual: usual.map((u) => ({ org: u.org, name: u.name, role: u.role, n: u.n })) };
}
