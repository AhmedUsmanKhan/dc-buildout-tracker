// Entity resolution: cluster signals into sites.
// Order of evidence: coordinates + organisation → address geocode → county + organisation.
// Thresholds are configurable here and published in meta.json so the method is inspectable.
import { TYPES } from './lib/signal.mjs';
import { displayRole } from './lib/orgs.mjs';
import { countyAt, countyByName, geocode, loadPlaces, placeLookup } from './lib/geo.mjs';
import { haversineM, sha, slug } from './lib/util.mjs';

export const RESOLVE = {
  same_name_m: 2500, // two signals carrying the same project name merge within this distance
  same_org_m: 900, // two signals naming the same parent organisation merge within this distance
  unknown_org_m: 350, // a signal with no recognised organisation joins the nearest site within this distance
  diff_org_m: 60, // different named organisations merge only when effectively on the same spot
  cell_deg: 0.02,
};

const OWNERISH = new Set(['owner', 'developer', 'operator', 'sponsor', 'tenant', 'applicant']);
const SITE_ORG_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);

const GENERIC_WORDS = /\b(data ?cent(er|re)s?|datacent(er|re)s?|campus|project|llc|l l c|inc|corp|corporation|company|the|facility|site|construction|expansion|auxiliary)\b/g;
/** A project name reduced to its distinctive part, or null when too generic to match on. */
function nameKey(sig) {
  const raw = sig.facts?.site_name;
  if (!raw) return null;
  const k = String(raw).toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(GENERIC_WORDS, ' ').replace(/\s+/g, ' ').trim();
  return k.length >= 6 ? k : null;
}

/** The organisation that identifies a site for matching purposes (never a consultant or contractor). */
function identityOrg(sig, book) {
  let fallback = null;
  for (const o of sig.orgs) {
    if (!OWNERISH.has(o.role)) continue;
    const r = book.resolve(o.name);
    if (!r) continue;
    if (r.known && SITE_ORG_TYPES.has(r.type)) return r;
    if (r.known) continue; // a known engineer/contractor filing as applicant is not the site identity
    if (!fallback && o.role !== 'applicant') fallback = r;
  }
  return fallback;
}

export async function resolveSites(signals, book, log = () => {}) {
  // 1. fill coordinates from addresses where a signal has none
  let geocoded = 0;
  for (const s of signals) {
    if (s.lat !== null || !s.address || !s.state) continue;
    if (!TYPES[s.type].official) continue;
    const q = [s.address, s.city].filter(Boolean).join(', ');
    const hit = await geocode(q, s.state);
    if (hit) {
      s.lat = hit.lat;
      s.lon = hit.lon;
      s.loc = 'address';
      geocoded++;
    }
  }
  if (geocoded) log(`geocoded ${geocoded} addresses`);

  // 1b. a record that names only a town: put it at the town centre and mark it approximate
  await loadPlaces();
  let towns = 0;
  for (const s of signals) {
    if (s.lat !== null || !s.city || !s.state) continue;
    const p = placeLookup(s.city, s.state);
    if (!p) continue;
    s.declared_county = s.county ?? null;
    s.lat = +p.lat.toFixed(4);
    s.lon = +p.lon.toFixed(4);
    s.loc = 'city';
    towns++;
  }
  if (towns) log(`placed ${towns} town-only records at the town centre`);

  // 2. county for every located signal
  for (const s of signals) {
    if (s.lat === null) continue;
    // a town can straddle counties, so a county written on the record itself wins over the town centre's
    const c = (s.loc === 'city' && s.declared_county && countyByName(s.state, s.declared_county)) || countyAt(s.lat, s.lon);
    if (c) {
      s.county = c.name;
      s.state = c.state ?? s.state;
      s.fips = c.fips;
    }
    delete s.declared_county;
  }

  // 3. greedy clustering, most trusted locations first
  const order = [...signals].sort(
    (a, b) => TYPES[a.type].rank - TYPES[b.type].rank || (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.id.localeCompare(b.id),
  );
  const sites = [];
  const grid = new Map();
  const cellKey = (lat, lon) => `${Math.floor(lat / RESOLVE.cell_deg)}|${Math.floor(lon / RESOLVE.cell_deg)}`;
  const near = (lat, lon) => {
    const cx = Math.floor(lat / RESOLVE.cell_deg);
    const cy = Math.floor(lon / RESOLVE.cell_deg);
    const out = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(grid.get(`${cx + i}|${cy + j}`) ?? []));
    return out;
  };
  const newSite = (sig, ident) => {
    const site = { anchor: sig, lat: sig.lat, lon: sig.lon, loc: sig.loc, ident: ident ?? null, signals: [sig], names: new Set([nameKey(sig)].filter(Boolean)) };
    sites.push(site);
    if (sig.lat !== null) {
      const k = cellKey(sig.lat, sig.lon);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(site);
    }
    return site;
  };

  const unlocated = [];
  for (const sig of order) {
    if (sig.lat === null) {
      unlocated.push(sig);
      continue;
    }
    const ident = identityOrg(sig, book);
    // county- or city-precision points are not real coordinates: match by organisation + county instead
    if (sig.loc === 'county' || sig.loc === 'city') {
      unlocated.push(sig);
      continue;
    }
    let best = null;
    let bestD = Infinity;
    for (const site of near(sig.lat, sig.lon)) {
      const d = haversineM(sig.lat, sig.lon, site.lat, site.lon);
      let limit;
      if (ident && site.ident) limit = ident.id === site.ident.id ? RESOLVE.same_org_m : RESOLVE.diff_org_m;
      else limit = RESOLVE.unknown_org_m;
      if (d <= limit && d < bestD) {
        best = site;
        bestD = d;
      }
    }
    // same project name a little further away (a campus is larger than the distance limits above)
    const nk = nameKey(sig);
    if (!best && nk) {
      for (const site of near(sig.lat, sig.lon)) {
        if (!site.names.has(nk)) continue;
        if (ident && site.ident && ident.id !== site.ident.id) continue;
        const d = haversineM(sig.lat, sig.lon, site.lat, site.lon);
        if (d <= RESOLVE.same_name_m && d < bestD) {
          best = site;
          bestD = d;
        }
      }
    }
    if (best) {
      best.signals.push(sig);
      if (nk) best.names.add(nk);
      if (!best.ident && ident) best.ident = ident;
    } else newSite(sig, ident);
  }

  // 4. signals without usable coordinates: attach by organisation + county (or city), else stand alone
  const index = new Map(); // `${state}|${county}|${orgId}` → [site]
  const add = (k, site) => {
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(site);
  };
  const byName = new Map(); // `${state}|${county}|${nameKey}` → site
  for (const site of sites) {
    const a = site.anchor;
    if (site.ident && a.state && a.county) add(`${a.state}|${a.county.toLowerCase()}|${site.ident.id}`, site);
    if (a.state && a.county) for (const nk of site.names) byName.set(`${a.state}|${a.county.toLowerCase()}|${nk}`, byName.has(`${a.state}|${a.county.toLowerCase()}|${nk}`) ? null : site);
  }
  let attached = 0;
  let standalone = 0;
  const leads = [];
  for (const sig of unlocated) {
    const ident = identityOrg(sig, book);
    let target = null;
    if (ident && sig.state && sig.county) {
      const c = index.get(`${sig.state}|${sig.county.toLowerCase()}|${ident.id}`);
      if (c?.length === 1) target = c[0];
      else if (c?.length > 1 && sig.facts.site_name) {
        const want = slug(sig.facts.site_name);
        target = c.find((s) => s.signals.some((x) => x.facts.site_name && slug(x.facts.site_name) === want)) ?? null;
      }
    }
    // no organisation match: the same project name in the same county (only when exactly one site has it)
    const nk = nameKey(sig);
    if (!target && nk && sig.state && sig.county) target = byName.get(`${sig.state}|${sig.county.toLowerCase()}|${nk}`) ?? null;
    if (target) {
      target.signals.push(sig);
      attached++;
      continue;
    }
    // Press and hiring signals never create a map point on their own. Neither do grid requests
    // that do not name the customer: those are published as power demand by county instead.
    if (sig.facts.grid_only || ['news', 'job_posting', 'corporate_filing'].includes(sig.type)) {
      leads.push(sig);
      continue;
    }
    // A strong record with only a county/city: place it at the county centroid and say so.
    if (sig.lat === null) {
      const c = countyByName(sig.state, sig.county);
      if (!c) {
        leads.push(sig);
        continue;
      }
      sig.lat = +c.cy.toFixed(4);
      sig.lon = +c.cx.toFixed(4);
      sig.loc = 'county';
      sig.fips = c.fips;
    }
    const site = newSite(sig, ident);
    standalone++;
    if (nk && sig.state && sig.county && !byName.has(`${sig.state}|${sig.county.toLowerCase()}|${nk}`)) byName.set(`${sig.state}|${sig.county.toLowerCase()}|${nk}`, site);
    if (ident && sig.state && sig.county) add(`${sig.state}|${sig.county.toLowerCase()}|${ident.id}`, site);
  }
  log(`sites: ${sites.length} (${attached} unlocated signals attached, ${standalone} county-level sites, ${leads.length} unattached leads)`);

  // 5. shape sites
  const shaped = sites.map((site) => shape(site, book));
  return { sites: shaped, leads };
}

function shape(site, book) {
  const a = site.anchor;
  const sigs = site.signals.sort((x, y) => (x.date ?? '9999').localeCompare(y.date ?? '9999'));
  // organisations by display role, with provenance
  const roles = new Map(); // `${role}|${orgId}` → entry
  for (const s of sigs) {
    for (const o of s.orgs) {
      const r = book.resolve(o.name);
      if (!r) continue;
      const role = displayRole(o.role, r.type);
      const k = `${role}|${r.id}`;
      if (!roles.has(k)) {
        const full = book.get(r.id);
        roles.set(k, {
          role,
          org: r.id,
          name: r.name,
          type: r.type,
          known: r.known,
          filed_as: new Set(),
          tie: full?.cadence_tie ?? null,
          tie_source: full?.cadence_tie_source ?? null,
          signals: [],
          official: false,
        });
      }
      const e = roles.get(k);
      if (o.name && o.name.toUpperCase() !== r.name.toUpperCase()) e.filed_as.add(o.name);
      e.signals.push(s.id);
      if (TYPES[s.type].official) e.official = true;
    }
  }
  // An operator named only in the project title of a filing ("Microsoft PHX 15 Data Center") is still on the record.
  // It is added as the owner, or as the tenant when a different operator already holds the site, and marked as such.
  for (const s of sigs) {
    const title = s.facts?.site_name;
    if (!title) continue;
    for (const r of book.titleOperators(title)) {
      if ([...roles.values()].some((e) => e.org === r.id)) continue;
      const held = [...roles.values()].some((e) => e.known && SITE_ORG_TYPES.has(e.type) && ['owner', 'developer'].includes(e.role));
      const role = held ? 'tenant' : 'owner';
      const full = book.get(r.id);
      roles.set(`${role}|${r.id}`, {
        role,
        org: r.id,
        name: r.name,
        type: r.type,
        known: true,
        filed_as: new Set([`named in the project title "${String(title).slice(0, 80)}"`]),
        tie: full?.cadence_tie ?? null,
        tie_source: full?.cadence_tie_source ?? null,
        signals: [s.id],
        official: TYPES[s.type].official,
        from_title: true,
      });
    }
  }
  const orgs = [...roles.values()].map((e) => ({ ...e, filed_as: [...e.filed_as].slice(0, 4), signals: [...new Set(e.signals)] }));
  const named = sigs.find((s) => s.facts.site_name)?.facts.site_name ?? null;
  const state = a.state ?? sigs.find((s) => s.state)?.state ?? null;
  const county = a.county ?? sigs.find((s) => s.county)?.county ?? null;
  const city = sigs.find((s) => s.city)?.city ?? null;
  return {
    id: `${(state ?? 'us').toLowerCase()}-${sha(a.id)}`,
    lat: site.lat,
    lon: site.lon,
    loc: site.loc ?? 'exact',
    state,
    county,
    city,
    fips: a.fips ?? sigs.find((s) => s.fips)?.fips ?? null,
    address: sigs.find((s) => s.address)?.address ?? null,
    site_name: named,
    ident: site.ident,
    orgs,
    signals: sigs,
  };
}
