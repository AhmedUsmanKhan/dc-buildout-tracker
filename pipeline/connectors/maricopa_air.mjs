// Maricopa County (Phoenix) air quality permits. The county has its own facility type for data centers
// over 100 MW, and marks equipment that is permitted but "not yet installed".
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, DC_RE } from '../lib/util.mjs';

const LAYER = 'https://gis.maricopa.gov/arcgis/rest/services/AQD/ImpactFacility/MapServer/0';

// A row can mention a data center without being one. Left out: an office that also holds a server room
// ("Offices and Data Center"), a school or college, and asbestos notices (demolition paperwork, not a permit to run
// generators). Pure: a is the layer's attribute row.
const OFFICE_FIRST = /^\s*(admin\w*\s+)?offices?\s*(and|&|\/|,)\s*data\s*cent|^\s*office building\b|\bdata\s*\/\s*call cent/i;
const SCHOOL = /\b(college|schools?)\b|\buniversity\b(?!\s+(drive|dr|ave|avenue|blvd|road|rd|st|street|pkwy|parkway)\b)/i; // "University Drive LLC" is an address
export function notADataCenter(a) {
  const big = /Data Centers/i.test(a.facility_type_dsc ?? '');
  if (big) return null;
  if (/asbestos/i.test(a.permit_classification_dsc ?? '')) return 'asbestos notice';
  if (OFFICE_FIRST.test(a.facility_desc ?? '')) return 'office with a server room';
  if (SCHOOL.test(`${a.name ?? ''} ${a.facility_desc ?? ''}`)) return 'school or college';
  return null;
}

export const meta = {
  id: 'maricopa_air',
  name: 'Maricopa County air permits (data centers)',
  publisher: 'Maricopa County Air Quality Department',
  kind: 'County government map layer (GIS) of air permits.',
  url: 'https://www.maricopa.gov/1244/Air-Quality',
  cadence: 'weekly',
  geography: 'Maricopa County, Arizona',
  what: 'Data center air permits in the Phoenix area: owner, permit number and status, parcel number, and whether the equipment is installed yet.',
  license: 'County public record (no licence stated on the service).',
  registry: ['maricopa_aqd_facilities'],
};

export async function run({ log }) {
  const where = "facility_type_dsc LIKE '%Data%' OR UPPER(facility_nm) LIKE '%DATA CENTER%' OR UPPER(facility_desc) LIKE '%DATA CENTER%'";
  // this server does not page, so one request (a few hundred rows at most)
  const q = new URLSearchParams({ where, returnGeometry: 'false', f: 'json', outFields: 'facility_id,facility_nm,address1,city,parcel_no,name,facility_type_dsc,facility_desc,permit_nbr,permit_status_cd,permit_classification_dsc,operating_status_dsc,OnBaseWebLink,latitude,longitude' });
  const data = await getJson(`${LAYER}/query?${q}`, { ttlHours: 24 * 3, timeoutMs: 90000 });
  if (data.error) throw new Error(`ArcGIS error: ${JSON.stringify(data.error).slice(0, 160)}`);
  const feats = data.features ?? [];
  const signals = [];
  const tally = {};
  const left = {};
  for (const f of feats) {
    const a = f.attributes;
    const big = /Data Centers/i.test(a.facility_type_dsc ?? '');
    if (!big && !DC_RE.test(`${a.facility_nm} ${a.facility_desc}`)) continue; // the mixed type also holds warehouses
    const op = clean(a.operating_status_dsc) ?? '';
    if (/permanently shut/i.test(op)) continue;
    if (/closed|removed|out of business|inactive/i.test(op)) continue;
    const why = notADataCenter(a);
    if (why) {
      left[why] = (left[why] ?? 0) + 1;
      continue;
    }
    // A dust-control permit covers earthmoving on a construction site. It is held by the builder while work is under
    // way, so it marks construction, not a running facility, and it is not an air permit for generators.
    const dust = /dust/i.test(a.permit_classification_dsc ?? '');
    const pending = !dust && (a.permit_status_cd === 'PI' || /not yet installed/i.test(op));
    const bucket = dust ? 'dust permit (earthworks under way)' : pending ? 'not yet installed or pending' : op || 'other';
    tally[bucket] = (tally[bucket] ?? 0) + 1;
    const acres = clean(a.facility_type_dsc)?.toLowerCase();
    const name = clean(a.facility_nm);
    signals.push(
      makeSignal('maricopa_air', a.facility_id, {
        type: pending ? 'air_permit_pending' : 'air_permit',
        stage: dust ? 'S5' : pending ? null : 'S6',
        date: null,
        title: dust
          ? `${name}: Maricopa County dust-control permit for earthworks${acres && /acre/.test(acres) ? ` (${acres})` : ''}, active`
          : `${name}: Maricopa County air permit ${a.permit_nbr ?? '(pending)'}${big ? ', classed as a data center over 100 MW' : ''}${pending ? ', equipment not yet installed' : ''}`,
        url: a.OnBaseWebLink ?? 'https://www.maricopa.gov/1244/Air-Quality',
        lat: a.latitude,
        lon: a.longitude,
        address: clean(a.address1),
        city: clean(a.city),
        county: 'Maricopa',
        state: 'AZ',
        orgs: a.name ? [{ name: clean(a.name), role: 'applicant' }] : [],
        facts: { site_name: name, permit_no: a.permit_nbr ? `Maricopa ${a.permit_nbr}` : null, permit_class: clean(a.permit_classification_dsc), status: op.toLowerCase() || null, parcel: clean(a.parcel_no), over_100mw: big || null },
      }),
    );
  }
  log(`${signals.length} facilities ${JSON.stringify(tally)}${Object.keys(left).length ? `; left out ${JSON.stringify(left)}` : ''}`);
  return { signals };
}
