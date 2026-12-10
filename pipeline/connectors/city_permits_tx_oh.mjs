// More city building-permit feeds: Dallas, San Antonio, the Williamson County towns north of Austin
// (Round Rock, Hutto, Taylor, Georgetown) and the site engineering permits of Columbus, Ohio.
// Same idea as city_permits.mjs: ask each open-data API for permits that mention a data center and
// keep only the ones large enough to be a building project (not a single circuit or a server closet).
import { getJson } from '../lib/http.mjs';
import { geocode, saveGeocodeCache } from '../lib/geo.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { permitSignal, socrata, org, isDC, usd, day, dead } from '../lib/permits.mjs';

const SRC = 'city_permits_tx_oh';
const big = (value, sqft) => (usd(value) ?? 0) >= 1_000_000 || (num(sqft) ?? 0) >= 20_000;
const opt = { ttlHours: 20, timeoutMs: 90000, retries: 1 };

// Dallas staff put routing notes in front of the description ("QTEAM MEETING 12.2.2025", "MCR", "DO NOT ISSUE ... SEE <name>").
const dallasDesc = (t) =>
  clean(
    String(t ?? '')
      .replace(/^.*?QTEAM\s+(?:INHOUSE|MEETING\s+[\d.]+)\s*(?:\(ALL DAY\))?\s*-?\s*/i, '')
      .replace(/^DO NOT ISSUE[^-]*-\s*[^-]*-\s*/i, '')
      .replace(/^MCR\s+/i, ''),
  );
// "T D INDUSTRIES INC 13850 DIPLOMAT, FARMERS BRANCH, TX 75234 (972) ..." -> company name only
const dallasContractor = (t) => clean(String(t ?? '').split(/\s+(?=\d|P\.?O\.? BOX)/i)[0]);

async function sanAntonio(resource) {
  const j = await getJson(`https://data.sanantonio.gov/api/3/action/datastore_search?resource_id=${resource}&q=%22data+center%22&limit=1000`, opt);
  return (j?.result?.records ?? []).map((r) => ({ ...r, _resource: resource }));
}

const FEEDS = {
  'Dallas, TX': async () => {
    const rows = await socrata('https://www.dallasopendata.com/resource/e7gq-4sah.json', "upper(work_description) like '%DATA CENTER%' OR upper(work_description) like '%DATACENTER%'");
    const out = [];
    for (const r of rows) {
      // trade permits (electrical, mechanical, plumbing, security) repeat the parent building permit
      if (!/building|alteration addition|new construction/i.test(r.permit_type ?? '') || /electrical|mechanical|plumbing|security/i.test(r.permit_type ?? '')) continue;
      const issued = day(r.issued_date);
      if (!issued || issued < '2021-01-01' || !big(r.value, r.area)) continue;
      const street = clean(String(r.street_address ?? '').split(',')[0]);
      const hit = street ? await geocode(`${street}, Dallas, TX`, 'TX') : null;
      const held = /do not issue/i.test(r.work_description ?? '');
      out.push(
        permitSignal(SRC, {
          id: r.permit_number, desc: dallasDesc(r.work_description), applied: held ? r.issued_date : null, issued: held ? null : r.issued_date,
          value: r.value, sqft: r.area, status: clean(r.permit_type), url: `https://www.dallasopendata.com/resource/e7gq-4sah.json?permit_number=${encodeURIComponent(r.permit_number)}`,
          lat: hit?.lat, lon: hit?.lon, loc: hit ? 'address' : null, address: street ? titleCase(street) : null, city: 'Dallas', county: 'Dallas', state: 'TX',
          orgs: org(dallasContractor(r.contractor), 'contractor'),
        }),
      );
    }
    return out;
  },
  'San Antonio, TX': async () => {
    // issued since 2025, issued 2020 to 2024, and applications still in review
    const rows = [...(await sanAntonio('c21106f9-3ef5-4f3a-8604-f992b4db7512')), ...(await sanAntonio('c22b1ef2-dcf8-4d77-be1a-ee3638092aab')), ...(await sanAntonio('fbb7202e-c6c1-475b-849e-c5c2cfb65833'))];
    // one permit number carries a row per trade; the commercial row holds the valuation and floor area
    const byPermit = new Map();
    for (const r of rows) {
      const id = clean(r['PERMIT #']);
      if (!id || !/^comm/i.test(r['PERMIT TYPE'] ?? '') || !isDC(r['PROJECT NAME'])) continue;
      const prev = byPermit.get(id);
      if (!prev || (usd(r['DECLARED VALUATION']) ?? 0) > (usd(prev['DECLARED VALUATION']) ?? 0)) byPermit.set(id, r);
    }
    const nul = (v) => (v === 'NULL' ? null : v);
    const out = [];
    const valued = new Set();
    for (const r of byPermit.values()) {
      if (!big(nul(r['DECLARED VALUATION']), nul(r['AREA (SF)']))) continue;
      const name = clean(String(r['PROJECT NAME']).replace(/\*\*.*?\*\*/g, ' ').replace(/\bspecial project\b\s*-?\s*/gi, '').replace(/^[-\s]+/, '').replace(/^(SPC?|EX)\b[-\s]*/, '').replace(/^[-\s]+|[-\s]+$/g, ''));
      const street = clean(String(nul(r.ADDRESS) ?? '').split(',')[0]);
      let lat = num(nul(r.Y_COORD));
      let lon = num(nul(r.X_COORD));
      let loc = null;
      if (lat === null && street) {
        const hit = await geocode(`${street}, San Antonio, TX`, 'TX');
        if (hit) [lat, lon, loc] = [hit.lat, hit.lon, 'address'];
      }
      // the city repeats one project-wide valuation and floor area on every permit of a phased project; state it once
      const key = `${street}|${nul(r['DECLARED VALUATION'])}|${nul(r['AREA (SF)'])}`;
      const repeat = valued.has(key);
      valued.add(key);
      out.push(
        permitSignal(SRC, {
          id: r['PERMIT #'], name, desc: `${clean(r['PERMIT TYPE'])}${nul(r['WORK TYPE']) ? ` (${String(r['WORK TYPE']).toLowerCase()})` : ''}`,
          applied: nul(r['DATE SUBMITTED']), issued: nul(r['DATE ISSUED']), value: repeat ? null : nul(r['DECLARED VALUATION']), sqft: repeat ? null : nul(r['AREA (SF)']), status: clean(r['PERMIT TYPE']),
          url: `https://data.sanantonio.gov/api/3/action/datastore_search?resource_id=${r._resource}&filters=${encodeURIComponent(JSON.stringify({ 'PERMIT #': r['PERMIT #'] }))}`,
          lat, lon, loc, address: street ? titleCase(street) : null, city: 'San Antonio', county: 'Bexar', state: 'TX',
          orgs: org(nul(r['PRIMARY CONTACT']), 'applicant'),
          facts: repeat ? { value_note: 'project-wide valuation is stated on an earlier permit of the same project' } : {},
        }),
      );
    }
    return out;
  },
  'Williamson County, TX': async () => {
    const rows = await socrata('https://data.wcad.org/resource/fqhf-gyjx.json', "upper(permitdesc) like '%DATA CENTER%' OR upper(permitdesc) like '%DATACENTER%'");
    // the appraisal district repeats a permit for every tax year; keep the first issue of each permit number
    const byPermit = new Map();
    for (const r of rows) {
      if (/CITY OF AUSTIN/i.test(r.issuingagencydescription ?? '')) continue; // Austin has its own feed
      if (/control and data center|transmission operations/i.test(r.permitdesc ?? '')) continue; // a utility control room, not a data center
      const prev = byPermit.get(r.permitnumber);
      if (!prev || String(r.issuedate) < String(prev.issuedate)) byPermit.set(r.permitnumber, r);
    }
    const out = [];
    for (const r of byPermit.values()) {
      const d = r.permitdesc ?? '';
      const sqft = num(/([\d,]{5,})\s*(?:sq\.?\s?ft|sf)\b/i.exec(d)?.[1]?.replace(/,/g, ''));
      const value = usd(/\$\s?([\d,]{6,})/.exec(d)?.[1]) ?? usd(r.amount);
      if (!big(value, sqft)) continue;
      const town = titleCase(clean(String(r.issuingagencydescription ?? '').replace(/^city of\s+/i, '')) ?? '');
      const street = clean(String(r.situsaddress ?? '').split(',')[0]);
      const hit = street && town ? await geocode(`${street}, ${town}, TX`, 'TX') : null;
      out.push(
        permitSignal(SRC, {
          id: r.permitnumber, name: titleCase(clean(d.split('//').find((p) => isDC(p))?.replace(/\s*-?\s*[\d,]{5,}\s*(sq\.?\s?ft|sf)\b.*$/i, '').replace(/\(.*?\)/g, '')) ?? '') || null,
          desc: `${clean(r.permittypedescription)}: ${clean(d)}`, issued: r.issuedate, value, sqft, status: clean(r.permittypedescription),
          url: `https://data.wcad.org/resource/fqhf-gyjx.json?permitnumber=${encodeURIComponent(r.permitnumber)}`,
          lat: hit?.lat, lon: hit?.lon, loc: hit ? 'address' : null, address: street ? titleCase(street) : null, city: town || null, county: 'Williamson', state: 'TX',
          facts: { parcel: clean(r.quickrefid) },
        }),
      );
    }
    return out;
  },
  'Columbus, OH (site engineering)': async () => {
    const where = "UPPER(B1_WORK_DESC) LIKE '%DATA CENTER%' OR UPPER(B1_SHORT_NOTES) LIKE '%DATA CENTER%'";
    // the applicant's contact person is a separate field and is not requested
    const fields = 'B1_ALT_ID,B1_PER_TYPE,B1_PARCEL_NBR,SITE_ADDRESS,B1_SHORT_NOTES,APPLICANT_BUS_NAME,B1_FILE_DD,B1_APPL_STATUS,B1_WORK_DESC,ACA_URL';
    const j = await getJson(`https://maps2.columbus.gov/arcgis/rest/services/Schemas/BuildingZoning/MapServer/22/query?where=${encodeURIComponent(where)}&outFields=${fields}&outSR=4326&f=json`, opt);
    if (j.error) throw new Error(`ArcGIS error: ${JSON.stringify(j.error).slice(0, 120)}`);
    return (j.features ?? []).map((f) => {
      const a = f.attributes;
      const name = clean(a.B1_SHORT_NOTES);
      const firm = orgOnly(clean(a.APPLICANT_BUS_NAME));
      const sqft = num(/([\d,]{5,})\s*square f/i.exec(a.B1_WORK_DESC ?? '')?.[1]?.replace(/,/g, ''));
      return makeSignal(SRC, `columbus|${a.B1_ALT_ID}`, {
        type: 'site_plan',
        date: day(a.B1_FILE_DD),
        title: `${name ?? 'Data center site'}: Columbus site engineering permit ${a.B1_ALT_ID} filed (${clean(a.B1_PER_TYPE)?.toLowerCase() ?? 'site plan'}, status: ${clean(a.B1_APPL_STATUS)?.toLowerCase() ?? 'not stated'})`,
        url: clean(a.ACA_URL) ?? 'https://opendata.columbus.gov/',
        lat: f.geometry?.y,
        lon: f.geometry?.x,
        address: a.SITE_ADDRESS ? titleCase(clean(a.SITE_ADDRESS)) : null,
        city: 'Columbus',
        state: 'OH',
        orgs: firm ? [{ name: firm, role: 'applicant' }] : [],
        method: 'extracted',
        facts: { site_name: name, permit_no: `Columbus ${a.B1_ALT_ID}`, status: clean(a.B1_APPL_STATUS), parcel: clean(a.B1_PARCEL_NBR), sqft: sqft >= 20_000 ? sqft : null, quote: clean(a.B1_WORK_DESC)?.slice(0, 320) },
      });
    });
  },
};

export const meta = {
  id: SRC,
  name: 'City building permits: Dallas, San Antonio, Williamson County and Columbus',
  publisher: 'City of Dallas, City of San Antonio, Williamson Central Appraisal District and City of Columbus',
  kind: 'Four city and county open-data portals, each queried through its public API.',
  url: 'https://www.dallasopendata.com/d/e7gq-4sah',
  cadence: 'daily',
  geography: 'Dallas, San Antonio and Williamson County, Texas; Columbus, Ohio',
  what: 'Building permits that mention a data center and are worth at least one million dollars or 20,000 sq ft, with issue date, declared value, floor area and the contractor where published. For Columbus: the site engineering (grading and storm water) permits filed before a building permit, which carry the project code name.',
  license: 'Each city or county open-data portal under its own open terms. Organisation names only; contact people are not requested or stored.',
  registry: ['dallas_building_permits', 'san_antonio_permits_issued', 'san_antonio_permit_applications_submitted', 'williamson_cad_building_permits', 'oh_columbus_permits'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [city, fn] of Object.entries(FEEDS)) {
    try {
      const got = (await fn()).filter((x) => !dead(x.facts.status));
      counts[city] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${city} (${String(e.message).slice(0, 50)})`);
    }
  }
  if (!process.env.DC_NO_STORE_WRITE) await saveGeocodeCache();
  log(`${JSON.stringify(counts)}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no feed answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Feeds that did not answer: ${failed.join('; ')}` : null };
}
