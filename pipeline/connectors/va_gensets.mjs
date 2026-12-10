// Generator counts and ratings from Virginia air permits, transcribed permit by permit by the
// Better Data Center Project (CC BY 4.0). Gives a size estimate and names the engine maker.
import { get, getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { clean, num, isoDate } from '../lib/util.mjs';
import { VA_AIR } from './va_deq_air.mjs';

const CSV = 'https://raw.githubusercontent.com/jsbangsund/data-center-generator-permits/main/data/air_permits_VA.csv';

/**
 * The spreadsheet writes 1 January when only the year of a permit is known (or guessed): "1/1/2000".
 * Such a date is not a permit date, so it is treated as missing. Pure.
 */
export const permitDate = (raw) => {
  const d = isoDate(raw);
  return d && !/-01-01$/.test(d) ? d : null;
};

// Permit holders whose generators back up something other than a data center building.
const NOT_DC_HOLDER = /\buniversity\b|\bcollege\b|\bhealth\s?care\b|\bhospital\b|\bservice authority\b|\bNOAA\b|\bschools?\b/i;
export const notADataCenterHolder = (company) => NOT_DC_HOLDER.test(company ?? '');

const STREET = /^(st|street|ave|avenue|rd|road|dr|drive|blvd|boulevard|ln|lane|hwy|highway|way|pkwy|parkway|ct|court|pl|place|plaza|pike|tpke|turnpike|ter|terrace|cir|circle|sq|square|loop|trail|run)\.?,?$/i;
/** "21800 Beaumeade Circle Ashburn, VA 20147" -> street and town; null town when it cannot be read with confidence. */
export function vaPlace(loc) {
  const m = /^(.*?)[,\s]+(?:VA|Virginia)\s*\d{5}/.exec(loc ?? '');
  if (!m) return { address: null, city: null };
  const words = m[1].split(/\s+/);
  let cut = -1;
  for (let i = 0; i < words.length - 1; i++) if (STREET.test(words[i])) cut = i;
  const town = cut >= 0 ? words.slice(cut + 1).join(' ').replace(/,$/, '') : null;
  if (!town || !/^[A-Z][a-z]+( [A-Z][a-z]+){0,2}$/.test(town)) return { address: null, city: null };
  return { address: words.slice(0, cut + 1).join(' ').replace(/,$/, ''), city: town === 'Ashbum' ? 'Ashburn' : town }; // the sheet misspells Ashburn on two rows
}

export const meta = {
  id: 'va_gensets',
  name: 'Virginia data center generator permits',
  publisher: 'Better Data Center Project (from Virginia DEQ permits)',
  kind: 'Volunteer-maintained GitHub repository: a spreadsheet typed up from state permit documents.',
  url: 'https://github.com/jsbangsund/data-center-generator-permits',
  cadence: 'weekly',
  geography: 'Virginia',
  what: 'Backup generators on each Virginia air permit: how many, what rating, which manufacturer, and the permit dates. Used to estimate site size.',
  license: 'Data CC BY 4.0. Credit: Better Data Center Project.',
  registry: ['github_va_generator_permits'],
};

export async function run({ log }) {
  const rows = parseCsv(await get(CSV, { ttlHours: 24 * 3, timeoutMs: 60000 }), { headerRow: 1 });
  // coordinates come from the DEQ registration layer (same registration number)
  const pts = new Map();
  try {
    const gj = await getJson(VA_AIR, { ttlHours: 20, timeoutMs: 60000 });
    for (const f of gj.features ?? []) pts.set(String(f.properties.PLA_REG_NUM), f.geometry?.coordinates);
  } catch { /* fall back to the street address */ }
  const byReg = new Map();
  for (const r of rows) {
    const reg = clean(r.reg_no);
    const q = num(r.quantity);
    if (!reg || !q) continue;
    if (!byReg.has(reg)) byReg.set(reg, { reg, company: clean(r.company), loc: clean(r.site_location), county: clean(r.county), n: 0, kw: 0, makers: new Map(), first: null, last: null });
    const g = byReg.get(reg);
    const kw = num(r.capacity_kWe) ?? 0;
    g.n += q;
    g.kw += q * kw;
    const mk = clean(r.manufacturer);
    if (mk) g.makers.set(mk, (g.makers.get(mk) ?? 0) + q);
    const d0 = permitDate(r.original_permit_date);
    const d1 = permitDate(r.latest_permit_date);
    if (d0 && (!g.first || d0 < g.first)) g.first = d0;
    if (d1 && (!g.last || d1 > g.last)) g.last = d1;
  }
  const signals = [];
  let located = 0;
  let skipped = 0;
  for (const g of byReg.values()) {
    if (notADataCenterHolder(g.company)) {
      skipped++;
      continue;
    }
    const place = vaPlace(g.loc);
    const pt = pts.get(g.reg);
    if (pt) located++;
    const avg = g.kw && g.n ? Math.round(g.kw / g.n) : null;
    const makers = [...g.makers.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
    const m = /^(.*?),\s*([^,]+?)\s+VA\b/.exec(g.loc ?? '');
    const base = {
      url: 'https://github.com/jsbangsund/data-center-generator-permits',
      lat: pt?.[1] ?? null,
      lon: pt?.[0] ?? null,
      address: place.address ?? m?.[1] ?? null,
      city: place.city ?? m?.[2] ?? null,
      county: g.county,
      state: 'VA',
      orgs: [g.company && { name: g.company, role: 'applicant' }, ...makers.slice(0, 2).map((name) => ({ name, role: 'power_oem' }))].filter(Boolean),
    };
    const facts = { generators: g.n, generator_kw: avg, permit_no: `VA DEQ reg. ${g.reg}`, engine_makers: makers.join(', ') || null };
    const what = `${g.n} backup generators${avg ? ` averaging ${avg.toLocaleString('en-US')} kW` : ''}${makers.length ? ` (${makers.slice(0, 2).join(', ')})` : ''}`;
    if (g.first) signals.push(makeSignal('va_gensets', `${g.reg}|first`, { ...base, type: 'air_permit', date: g.first, title: `${g.company}: first generator air permit on registration ${g.reg}`, facts: { permit_no: facts.permit_no } }));
    signals.push(makeSignal('va_gensets', `${g.reg}|latest`, { ...base, type: 'air_permit', date: g.last ?? g.first, title: `${g.company}: air permit covers ${what}`, facts }));
  }
  log(`${byReg.size} registrations, ${located} placed from the DEQ layer; ${skipped} left out (holder is not a data center business)`);
  return { signals };
}
