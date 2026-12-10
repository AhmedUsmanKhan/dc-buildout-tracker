// FracTracker Alliance "Open U.S. Data Centers Tracker": a national list of proposed, approved and
// operating data centers compiled from news and filings, each row linking its sources.
// LICENCE: free to share for NON-COMMERCIAL use with credit. That fits this prototype; a commercial
// product must get FracTracker's permission or rebuild these rows from primary records.
import { arcgisQuery } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num } from '../lib/util.mjs';

const LAYER = 'https://services.arcgis.com/jDGuO8tYggdCCnUJ/arcgis/rest/services/data_centers_v4_agol_all/FeatureServer/0';
const PAGE = 'https://www.fractracker.org/2025/07/national-data-centers-tracker/';

// The tracker's status → the stage it supports. "Approved/Permitted/Under construction" is one bucket
// in the source, so it maps to the earlier of the two (design); a permit or imagery moves it on.
const STAGE = { 'pre-proposal': 'S0', proposed: 'S1', 'approved/permitted/under construction': 'S4', expanding: 'S5', operating: 'S6' };

const money = (v) => {
  const m = /\$?\s*([\d,.]+)\s*(billion|million|bn|b|m)?/i.exec(String(v ?? ''));
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? '').toLowerCase();
  return Math.round(n * (unit.startsWith('b') ? 1e9 : unit.startsWith('m') ? 1e6 : 1));
};
const splitOrgs = (v) =>
  String(v ?? '')
    .split(/\s*[/;]\s*|\s+and\s+|\s*,\s*(?!Inc|LLC|L\.L\.C|Ltd|LP|Corp)/i)
    .map((x) => clean(x))
    .filter((x) => x && x.length > 1 && !/^(unknown|n\/a|tbd|undisclosed|none)$/i.test(x));

export const meta = {
  id: 'fractracker',
  name: 'FracTracker national data center tracker',
  publisher: 'FracTracker Alliance',
  kind: "Non-profit's public map layer, compiled by hand from news reports and government filings.",
  url: PAGE,
  cadence: 'weekly',
  geography: 'United States',
  what: 'Proposed, approved and operating data centers nationwide with operator, MW range, acreage, cost and the news or filing each row is based on.',
  license: 'Non-commercial use with credit to FracTracker Alliance. Commercial use needs their permission.',
  registry: ['fractracker_us_data_centers'],
};

export async function run({ log }) {
  const feats = await arcgisQuery(LAYER, { resultRecordCount: 1000 }, { ttlHours: 24 * 3, timeoutMs: 90000 });
  const signals = [];
  const skipped = {};
  let press = 0;
  for (const f of feats) {
    const p = f.attributes ?? {};
    const status = clean(p.status) ?? '';
    const stage = STAGE[status.toLowerCase()];
    if (!stage) {
      skipped[status || 'blank'] = (skipped[status || 'blank'] ?? 0) + 1;
      continue;
    }
    if (/\bnot (a )?data ?cent/i.test(p.facility_name ?? '')) {
      skipped['not a data center'] = (skipped['not a data center'] ?? 0) + 1;
      continue;
    }
    const lat = num(p.lat) ?? f.geometry?.y;
    const lon = num(p.long) ?? f.geometry?.x;
    const low = num(p.mw_low);
    const high = num(p.mw_high);
    const mw = num(p.mw) || high || low || null;
    const sources = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => clean(p[`info_source_${i}`])).filter((u) => /^https?:\/\//.test(u ?? ''));
    // The tracker's developer column sometimes holds the applicant's law firm. A law firm is not the developer.
    const notLawFirm = (name) => !/\bLLP\b|\blaw (firm|offices?)\b|\battorneys?\b/i.test(name);
    const orgs = [...splitOrgs(p.operator_name).filter(notLawFirm).map((name) => ({ name, role: 'developer' })), ...splitOrgs(p.tenant).map((name) => ({ name, role: 'tenant' }))];
    const approx = /low/i.test(p.location_confidence ?? '');
    // The articles a row cites often carry their publication date in the address. Those become dated
    // press signals (headline taken from the address, nothing fetched), which is what lead time is measured against.
    for (const u of sources) {
      const d = /\/(20[12]\d)[/-](0[1-9]|1[0-2])[/-]([0-2]\d|3[01])(?:\/|-)/.exec(u);
      if (!d) continue;
      let host = '';
      let words = '';
      try {
        const url = new URL(u);
        host = url.hostname.replace(/^www\./, '');
        words = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '').replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_]+/g, ' ').replace(/\b\d{5,}\b/g, '').trim();
      } catch {
        continue;
      }
      if (words.length < 12) continue;
      press++;
      signals.push(
        makeSignal('fractracker', `press|${u}`, {
          type: 'news',
          date: `${d[1]}-${d[2]}-${d[3]}`,
          title: `${words.charAt(0).toUpperCase()}${words.slice(1)} (${host})`,
          url: u,
          lat,
          lon,
          loc: approx ? 'city' : 'exact',
          city: clean(p.city),
          county: clean(p.county),
          state: clean(p.state),
          orgs,
          method: 'extracted',
          facts: { outlet: host, cited_by: 'FracTracker', site_name: clean(p.facility_name) },
        }),
      );
    }
    signals.push(
      makeSignal('fractracker', p.facility_id ?? p.OBJECTID, {
        type: 'tracker_dataset',
        stage,
        date: p.date_created ? new Date(p.date_created).toISOString().slice(0, 10) : null,
        title: `${clean(p.facility_name) ?? 'Data center'}: ${status.toLowerCase()} (FracTracker tracker)`,
        url: sources[0] ?? PAGE,
        lat,
        lon,
        loc: approx ? 'city' : 'exact',
        address: clean(p.address),
        city: clean(p.city),
        county: clean(p.county),
        state: clean(p.state),
        orgs,
        facts: {
          mw,
          mw_basis: mw ? (low && high && low !== high ? `tracker entry, range ${low}–${high} MW` : 'tracker entry') : null,
          site_name: clean(p.facility_name),
          status: status.toLowerCase(),
          acres: num(p.property_size_acres),
          sqft: num(p.facility_size_sqft),
          cost_usd: money(p.project_cost),
          generators: num(p.number_of_generators),
          buildings: num(p.number_of_buildings),
          in_service: clean(p.expected_date_online),
          power_path: clean([p.power_source, p.dedicated_power_plant && !/^(no|n\/a|unknown)$/i.test(p.dedicated_power_plant) ? `dedicated plant: ${p.dedicated_power_plant}` : null].filter(Boolean).join('; ')),
          cooling: clean(p.cooling_type ?? p.cooling_system),
          opposition: /organized advocacy/i.test(p.resistance_status ?? '') ? 'organised community opposition' : /emerging concern/i.test(p.resistance_status ?? '') ? 'emerging community concern' : null,
          sources: sources.length > 1 ? sources.slice(0, 6) : null,
          updated: p.date_updated ? new Date(p.date_updated).toISOString().slice(0, 10) : null,
        },
      }),
    );
  }
  log(`${signals.length} rows used (${press} cited articles carried a date in their address); skipped ${JSON.stringify(skipped)}`);
  return { signals, note: `Skipped (not pipeline): ${Object.entries(skipped).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ') || 'none'}` };
}
