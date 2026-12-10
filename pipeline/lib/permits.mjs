// Shared helpers for building-permit and state-filing connectors.
import { getJson } from './http.mjs';
import { makeSignal } from './signal.mjs';
import { clean, num, isoDate, DC_RE } from './util.mjs';

const ORG_WORDS = /\b(llc|l\.l\.c|inc|corp|corporation|co|company|lp|llp|ltd|group|partners|associates|architects?|architecture|engineers?|engineering|construction|constructors|builders|contractors?|contracting|electric|electrical|mechanical|services|systems|properties|holdings|development|developers|realty|data|digital|technologies|design|consulting|consultants|city|county|university|authority|district|utilities|power|energy)\b|&/i;

/** True when a name reads as an organisation rather than a private person. People are never stored. */
export const orgLike = (name) => {
  const n = clean(name);
  return !!n && n.length > 2 && ORG_WORDS.test(n);
};

/** Strip a person's name that a portal has joined to a company ("Jane Roe for Acme LLC", "Jane Roe, Acme Engineers"). */
export function orgName(raw) {
  let n = clean(String(raw ?? '').replace(/\*\*.*?\*\*/g, ' '));
  if (!n) return null;
  const forSplit = /^.{3,40}?\s+(?:for|on behalf of|c\/o)\s+(.+)$/i.exec(n);
  if (forSplit && orgLike(forSplit[1])) n = forSplit[1];
  const comma = /^([A-Z][a-z]+ [A-Z][a-z.]+(?: [A-Z][a-z]+)?),\s*(.+)$/.exec(n);
  // "Tapaha Dynamics, LLC" is one company: a bare company suffix after the comma is not a second name
  const bareSuffix = /^(l\.?l\.?c|inc|incorporated|l\.?p|l\.?l\.?p|ltd|corp|corporation|co|company|n\.?a|pllc)\.?$/i;
  if (comma && !bareSuffix.test(comma[2].trim()) && !orgLike(comma[1]) && orgLike(comma[2])) n = comma[2];
  return orgLike(n) ? n : null;
}

/** An organisation entry for a signal, or nothing when the name looks like a person. */
export const org = (name, role) => {
  const n = orgName(name);
  return n ? [{ name: n, role }] : [];
};

/** Permits that went nowhere say nothing about a live project. */
export const dead = (status) => /expired|withdrawn|void|cancel|denied|revoked|abandon|no jurisdiction/i.test(status ?? '');

/** Dates as they come from open-data portals: epoch milliseconds, M/D/YY, M/D/YYYY h:mm, or ISO. */
export const day = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return new Date(v).toISOString().slice(0, 10);
  const s = String(v).trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isoDate(s);
};

export const usd = (v) => {
  const n = num(String(v ?? '').replace(/[^0-9.]/g, ''));
  return n && n > 0 ? n : null;
};

export const shortUsd = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion dollars` : n >= 1e6 ? `${Math.round(n / 1e6)} million dollars` : `${Math.round(n / 1e3)} thousand dollars`);

/** Is the text about a data center at all? */
export const isDC = (...text) => DC_RE.test(text.filter(Boolean).join(' '));

/** Is the permit large enough to say something about the project (not a sign or a single circuit)? */
export const material = (value, sqft, text) =>
  (usd(value) ?? 0) >= 1_000_000 || (num(sqft) ?? 0) >= 20_000 || /\bnew (construction|building|data ?cent)|ground.?up|core (and|&) shell|shell building/i.test(text ?? '');

/**
 * One building-permit signal.
 * p: {id, name, desc, applied, issued, final, value, sqft, status, url, lat, lon, loc, address, city, county, state, orgs, facts}
 */
export function permitSignal(source, p) {
  const issued = day(p.issued);
  const applied = day(p.applied);
  const value = usd(p.value);
  const sqft = num(p.sqft);
  const tidy = (t) => clean(String(t ?? '').replace(/^e?plan:.*?\]\s*/i, '').replace(/\*\*.*?\*\*/g, ' '));
  const fromDesc = tidy(p.desc);
  const name = clean(p.name) ?? (fromDesc ? (fromDesc.length > 72 ? `${fromDesc.slice(0, 70).replace(/\s+\S*$/, '')}…` : fromDesc) : 'Data center permit');
  const bits = [
    value && `declared value ${shortUsd(value)}`,
    sqft >= 1000 && `${Math.round(sqft).toLocaleString('en-US')} sq ft`,
    p.status && `status: ${clean(p.status).toLowerCase()}`,
  ].filter(Boolean);
  return makeSignal(source, p.id, {
    type: issued ? 'building_permit' : 'building_permit_app',
    stage: p.final ? 'S6' : null,
    date: issued ?? applied,
    title: `${name}: building permit ${p.id} ${issued ? 'issued' : 'applied for'}${bits.length ? ` (${bits.join(', ')})` : ''}`,
    url: p.url,
    lat: p.lat,
    lon: p.lon,
    loc: p.loc,
    address: p.address,
    city: p.city,
    county: p.county,
    state: p.state,
    orgs: p.orgs ?? [],
    facts: {
      site_name: clean(p.name),
      permit_no: String(p.id),
      cost_usd: value,
      sqft: sqft >= 20_000 ? sqft : null,
      status: clean(p.status),
      applied,
      scope: clean(p.desc)?.slice(0, 300),
      ...(p.facts ?? {}),
    },
  });
}

/** Socrata query with a where clause. */
export const socrata = (base, where, extra = '') =>
  getJson(`${base}?$where=${encodeURIComponent(where)}&$limit=5000${extra}`, { ttlHours: 20, timeoutMs: 90000 });
