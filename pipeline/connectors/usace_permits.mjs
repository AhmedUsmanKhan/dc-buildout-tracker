// Army Corps of Engineers permit actions that name a data center. A wetlands determination or permit
// request is one of the first public traces of a large greenfield campus.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';
import { clean, isoDate, STATES, isCrypto } from '../lib/util.mjs';
import { countyAt } from '../lib/geo.mjs';

const API = 'https://permits.ops.usace.army.mil/orm-public-api/permits/search';
const KIND = { jds: 'jurisdictional determination (which waters are regulated on the site)', pending: 'permit application pending', issued: 'permit issued', nepa_ea: 'environmental assessment', wrda: 'water resources review' };

export const meta = {
  id: 'usace_permits',
  name: 'Army Corps wetland and waters permits',
  publisher: 'US Army Corps of Engineers (regulatory public data)',
  kind: "Federal permit database, read through the Army Corps' public data service.",
  url: 'https://permits.ops.usace.army.mil/orm-public',
  cadence: 'weekly',
  geography: 'United States',
  what: 'Wetland determinations and Clean Water Act permit actions for projects named as data centers, with the district, the action taken and its date.',
  license: 'US government work. Applicant fields mix company and individual names, so only organisations already known to the tracker are kept.',
  registry: ['usace_orm_public', 'usace_rrs_public_notices'],
};

export async function run({ log }) {
  const book = await loadOrgBook();
  const feats = new Map();
  for (const q of ['"data center"', 'datacenter', '"data centre"']) {
    const j = await getJson(`${API}?max=500&sa=true&q=${encodeURIComponent(q)}`, { ttlHours: 24 * 3, timeoutMs: 90000, gapMs: 1500 });
    for (const f of j?.results?.features ?? j?.features ?? []) feats.set(`${f.properties.identifier}|${f.properties.vtype}`, f);
  }
  const signals = [];
  const kinds = {};
  for (const f of feats.values()) {
    const p = f.properties;
    const [lon, lat] = f.geometry?.coordinates ?? [];
    kinds[p.vtype] = (kinds[p.vtype] ?? 0) + 1;
    const orgs = book.mentions(p.applicant ?? '').slice(0, 2).map((o) => ({ name: o.name, role: 'applicant' }));
    const d = p.vdate && /^\d{8}$/.test(p.vdate) ? `${p.vdate.slice(0, 4)}-${p.vdate.slice(4, 6)}-${p.vdate.slice(6)}` : isoDate(p.dateReceived ?? p.displayDate);
    const where = lat && lon ? countyAt(lat, lon) : null;
    const name = clean(p.projectName);
    signals.push(
      makeSignal('usace_permits', `${p.identifier}|${p.vtype}`, {
        type: 'env_review',
        stage: p.vtype === 'issued' ? 'S3' : null,
        date: d,
        title: `${name}: Army Corps ${KIND[p.vtype] ?? 'permit action'} ${p.daNumber ?? p.identifier}${p.actionTaken && p.actionTaken !== 'N/A' ? ` (${clean(p.actionTaken).toLowerCase()})` : ''}`,
        url: `${API}?max=5&sa=true&q=${encodeURIComponent(`identifier:"${p.identifier}"`)}`,
        lat,
        lon,
        county: where?.name ?? null,
        state: where?.state ?? null,
        orgs,
        facts: { site_name: name, permit_no: `USACE ${p.daNumber ?? p.identifier}`, status: clean(p.actionTaken) !== 'N/A' ? clean(p.actionTaken) : KIND[p.vtype], district: clean(p.district), permit_type: clean(p.permitType) },
      }),
    );
  }
  log(`${signals.length} actions ${JSON.stringify(kinds)}`);
  // a crypto-mining site is not a data center lead
  return { signals: signals.filter((x) => !isCrypto(x.title)) };
}
