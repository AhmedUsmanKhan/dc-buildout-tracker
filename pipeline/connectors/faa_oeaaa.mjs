// FAA obstruction filings. Anyone raising a crane or a tall structure near an airport must notify the
// FAA first, so a cluster of crane filings that name a data center marks a job site weeks before the
// crane arrives. Read from the FAA's public regional archives (one file per region and year).
import { gunzipSync } from 'node:zlib';
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { clean, num, today, titleCase } from '../lib/util.mjs';

const REGIONS = ['AEA', 'ASO', 'ASW', 'AGL', 'ACE', 'ANM', 'AWP', 'ANE'];
const DC = /data\s?cent(er|re)|datacent(er|re)|data hall|hyperscale|data campus|amazon data services|vantage data|cloudhq|aligned data|stack infrastructure|cyrusone|digital realty|compass datacenters|edgecore|coreweave|stream data|powerhouse data|sabey data/i;
const PERSON = /^[A-Z][a-z]+ ([A-Z]\.? )?[A-Z][a-z]+$/;

export const meta = {
  id: 'faa_oeaaa',
  name: 'FAA crane and tall-structure filings',
  publisher: 'Federal Aviation Administration (OE/AAA)',
  kind: 'Federal filing system for cranes and tall structures, read through its public case downloads.',
  url: 'https://oeaaa.faa.gov/oeaaa/external/portal.jsp',
  cadence: 'weekly',
  geography: 'United States',
  what: 'Notices of proposed construction that name a data center: crane and building heights, the planned work dates and who filed.',
  license: 'US government work. Sponsor organisations only; representative names are not collected.',
  registry: ['faa_oeaaa_bulk_archive', 'faa_oeaaa_rest_caselist', 'faa_oeaaa_case_search'],
};

export async function run({ log }) {
  const year = new Date().getFullYear();
  const cells = new Map();
  const failed = [];
  let scanned = 0;
  for (const yr of [year - 1, year]) {
    for (const region of REGIONS) {
      let text;
      try {
        const bytes = await get(`https://oeaaa.faa.gov/oeaaa/oe3a-external-api/downloadArchives.do?fname=Part77${region}${yr}List.gzip`, {
          binary: true,
          ttlHours: yr === year ? 24 * 6 : 24 * 45,
          timeoutMs: 240000,
          retries: 1,
          gapMs: 2000,
          validate: (b) => b.length > 5000,
        });
        text = new TextDecoder('latin1').decode(bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes);
      } catch {
        failed.push(`${region} ${yr}`);
        continue;
      }
      for (const r of parseCsv(text)) {
        scanned++;
        // A location line such as "east of the existing Digital Realty facilities" names a neighbour, not the project,
        // so a location line that gives directions is not used for matching.
        const loc = r['LOCATION DESCRIPTION'] ?? '';
        const directions = /\b(existing|adjacent|near|next to|across from|behind|(north|south|east|west)\s+of)\b/i.test(loc);
        const blob = `${r['STRUCTURE NAME']} ${r['PROPOSAL DESCRIPTION']} ${directions ? '' : loc} ${r['SPONSOR NAME']}`;
        if (!DC.test(blob)) continue;
        const lat = num(r.LATITUDE);
        const lon = num(r.LONGITUDE);
        const date = clean(r['ENTERED DATE']);
        if (lat === null || lon === null || !date) continue;
        const key = `${Math.round(lat / 0.006)}|${Math.round(lon / 0.008)}`;
        if (!cells.has(key)) cells.set(key, { rows: [], lat: 0, lon: 0 });
        const c = cells.get(key);
        c.rows.push(r);
        c.lat += lat;
        c.lon += lon;
      }
    }
  }
  const signals = [];
  const now = today();
  for (const c of cells.values()) {
    const rows = c.rows.sort((a, b) => a['ENTERED DATE'].localeCompare(b['ENTERED DATE']));
    const first = rows[0];
    const last = rows[rows.length - 1];
    const count = (f) => {
      const m = new Map();
      for (const r of rows) { const v = clean(f(r)); if (v) m.set(v, (m.get(v) ?? 0) + 1); }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
    };
    const names = count((r) => r['STRUCTURE NAME']);
    const named = names.find((n) => DC.test(n)) ?? names[0] ?? 'Structure';
    const sponsors = count((r) => r['SPONSOR NAME']).filter((s) => !PERSON.test(s)).slice(0, 3);
    const height = Math.max(...rows.map((r) => num(r['AGL HEIGHT PROPOSED']) ?? 0));
    const starts = rows.map((r) => clean(r['WORK SCHEDULE BEGINNING DATE'])).filter(Boolean).sort();
    const ends = rows.map((r) => clean(r['WORK SCHEDULE ENDING DATE'])).filter(Boolean).sort();
    const cranes = rows.filter((r) => /crane/i.test(`${r['STRUCTURE TYPE']} ${r['STRUCTURE NAME']} ${r['PROPOSAL DESCRIPTION']}`)).length;
    const base = {
      type: 'faa_obstruction',
      lat: c.lat / rows.length,
      lon: c.lon / rows.length,
      city: titleCase(clean(first['STRUCTURE CITY']) ?? '') || null,
      county: titleCase(clean(first['STRUCTURE COUNTY NAME']) ?? '') || null,
      state: clean(first['STRUCTURE STATE']),
      orgs: sponsors.map((name) => ({ name, role: 'sponsor' })),
    };
    // Keep the words that made this a data center filing, so a reader can check the match. Sponsor names are left out.
    let why = null;
    for (const r of rows) {
      const t = clean(`${r['STRUCTURE NAME'] ?? ''}. ${r['PROPOSAL DESCRIPTION'] ?? ''}`) ?? '';
      const m = DC.exec(t);
      if (m) {
        why = t.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80).trim();
        break;
      }
    }
    const facts = {
      site_name: named,
      quote: why ?? 'Matched on the sponsor name, which is a data center company',
      filings: rows.length,
      crane_filings: cranes || null,
      height_ft: height || null,
      work_start: starts[0] ?? null,
      work_end: ends[ends.length - 1] ?? null,
      permit_no: `FAA ${first['STUDY (ASN)']}`,
      status: clean(last.STATUS),
    };
    const working = starts[0] && starts[0] <= now;
    const what = `${rows.length} FAA filing${rows.length === 1 ? '' : 's'}${cranes ? ` (${cranes} for cranes)` : ''}${height ? `, up to ${Math.round(height)} ft` : ''}${starts[0] ? `, work planned from ${starts[0]}` : ''}`;
    signals.push(makeSignal('faa_oeaaa', `${first['STUDY (ASN)']}|first`, { ...base, date: first['ENTERED DATE'], stage: working && cranes ? 'S5' : null, title: `${named}: ${what}`, url: `https://oeaaa.faa.gov/oeaaa/services/case/${first['STUDY (ASN)']}`, facts }));
    if (last['ENTERED DATE'] > first['ENTERED DATE']) {
      signals.push(makeSignal('faa_oeaaa', `${first['STUDY (ASN)']}|latest`, { ...base, date: last['ENTERED DATE'], stage: working && cranes ? 'S5' : null, title: `${named}: newest FAA filing ${last['STUDY (ASN)']} (${clean(last['STRUCTURE TYPE'])?.replace(/\$/g, ' / ').toLowerCase() ?? 'structure'})`, url: `https://oeaaa.faa.gov/oeaaa/services/case/${last['STUDY (ASN)']}`, facts: { site_name: named, quote: facts.quote, permit_no: `FAA ${last['STUDY (ASN)']}`, height_ft: num(last['AGL HEIGHT PROPOSED']) } }));
    }
  }
  log(`${scanned.toLocaleString('en-US')} filings scanned, ${cells.size} data center locations${failed.length ? `; archives that did not answer: ${failed.join(', ')}` : ''}`);
  return { signals, note: failed.length ? `Archives that did not answer: ${failed.join(', ')}` : null };
}
