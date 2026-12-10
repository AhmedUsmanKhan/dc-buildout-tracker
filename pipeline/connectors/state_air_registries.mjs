// State air-permit registers for Oregon, North Carolina, New Jersey and Florida. A data center needs an
// air permit for its backup generators, so each state's list of permitted air sources names the campuses
// and, in Oregon and North Carolina, gives one permit number per building phase.
// These are registers of permits already granted: they confirm that a site exists and who holds the permit.
import { get, getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { readWorkbook, cellDate } from '../lib/xlsx.mjs';
import { clean, num, titleCase, DC_RE } from '../lib/util.mjs';

const SRC = 'state_air_registries';
const opt = { ttlHours: 24 * 3, timeoutMs: 90000, retries: 1 };

// Operators whose facilities are data centers even when the facility name does not say "data center",
// with the spelling used when the register gives only a site code ("RACKSPACE NYC2", "AMAZON DATA SERV.").
const OPERATORS = [
  [/\bvadata\b/i, 'VADATA, Inc.'], [/\bamazon data serv\w*/i, 'Amazon Data Services'], [/\bstack\s+infra\w*/i, 'STACK Infrastructure'], [/\bflexential\b/i, 'Flexential'],
  [/\bqts\b/i, 'QTS'], [/\bntt global data/i, 'NTT Global Data Centers'], [/\baligned data/i, 'Aligned Data Centers'], [/\bdigital realty\b/i, 'Digital Realty'],
  [/\bcoreweave\b/i, 'CoreWeave'], [/\bequinix\b/i, 'Equinix'], [/\bcoresite\b/i, 'CoreSite'], [/\bcologix\b/i, 'Cologix'], [/\bcyrusone\b/i, 'CyrusOne'],
  [/\brackspace\b/i, 'Rackspace'], [/\bdatapipe\b/i, 'Datapipe'], [/\b365 data centers\b/i, '365 Data Centers'], [/\bnjfx\b/i, 'NJFX'], [/\bcontinent 8\b/i, 'Continent 8'],
  [/\bh5 data/i, 'H5 Data Centers'], [/\biron mountain data/i, 'Iron Mountain Data Centers'], [/\bdatabank\b/i, 'DataBank'], [/\bedgeconnex\b/i, 'EdgeConneX'],
];
const operator = (name) => OPERATORS.find(([re]) => re.test(name ?? ''))?.[1] ?? null;
const isDataCenter = (name) => DC_RE.test(name ?? '') || /\bdata\s*ctr\b/i.test(name ?? '') || !!operator(name) || /\(facebook\)/i.test(name ?? '');
/** The permit holder, when the facility name is a company and not just a site label ("Hillsboro Data Center"). */
const holder = (name) => {
  const known = operator(name);
  if (known) return [{ name: known, role: 'applicant' }];
  const company = /^(.*?\b(?:inc|llc|l\.?p|corp|corporation|company)\b\.?)/i.exec(String(name ?? '').replace(/\(.*?\)/g, ' '))?.[1];
  const n = company ? orgOnly(clean(company)) : null;
  return n ? [{ name: n, role: 'applicant' }] : [];
};
const ACRONYM = /\b(Vadata|Ntt|Qts|Njfx|Aig|Llc|Pdx\d+|Nnj\d+|Nyc?\d+|Or\d+|Pn-Dc|Hi)\b/g;
/** Register names are often all capitals and abbreviated; make them readable without changing what they say. */
const tidy = (name) => {
  const raw = clean(name);
  if (!raw) return null;
  const n = raw === raw.toUpperCase() ? titleCase(raw).replace(ACRONYM, (m) => m.toUpperCase()) : raw;
  return clean(n.replace(/\bServ\.(?=\s|$)/i, 'Services').replace(/Infrasturcture/i, 'Infrastructure').replace(/\bData Ctr\b/i, 'Data Center'));
};

async function arcgis(url, where, fields) {
  const j = await getJson(`${url}/query?where=${encodeURIComponent(where)}&outFields=${encodeURIComponent(fields)}&outSR=4326&f=json`, opt);
  if (j.error) throw new Error(`ArcGIS error: ${JSON.stringify(j.error).slice(0, 120)}`);
  return j.features ?? [];
}

const FEEDS = {
  Oregon: async () => {
    const like = ['DATA', 'VADATA', 'AMAZON', 'STACK', 'FLEXENTIAL', 'QTS', 'NTT', 'ALIGNED', 'FACEBOOK', 'DIGITAL REALTY', 'COREWEAVE'].map((n) => `UPPER(FACNAME) LIKE '%${n}%'`).join(' OR ');
    const feats = await arcgis('https://arcgis.deq.state.or.us/arcgis/rest/services/DEQ_Services/Facilities/FeatureServer/4', like, 'FACNAME,Reference,InterestType,InterestSubType,Status,DetailedReport1,LAT_DECIMAL_COORD,LONG_DECIMAL_COORD,LINE_1_ADDR,COUNTYNAME,ZIPCODE');
    const CLASS = { Standar: 'standard', Simple: 'simple', General: 'general', Basic: 'basic' };
    return feats
      .filter((f) => isDataCenter(f.attributes.FACNAME) && f.attributes.Reference)
      .map((f) => {
        const a = f.attributes;
        const name = tidy(a.FACNAME);
        const cls = CLASS[clean(a.InterestSubType)] ?? clean(a.InterestSubType)?.toLowerCase();
        const status = clean(a.Status)?.toLowerCase() ?? 'status not stated';
        return makeSignal(SRC, `or|${a.Reference}`, {
          type: 'air_permit',
          date: null, // the register gives no issue date
          title: `${name}: Oregon air contaminant discharge permit ${a.Reference} (${cls ? `${cls} permit, ` : ''}${status})`,
          url: clean(a.DetailedReport1) ?? 'https://www.deq.state.or.us/msd/profilerreports/',
          lat: a.LAT_DECIMAL_COORD,
          lon: a.LONG_DECIMAL_COORD,
          address: a.LINE_1_ADDR ? titleCase(clean(a.LINE_1_ADDR)) : null,
          county: a.COUNTYNAME ? titleCase(clean(a.COUNTYNAME)) : null, // the register's city column is unreliable and is not used
          state: 'OR',
          orgs: holder(name),
          facts: { site_name: name, permit_no: `Oregon ACDP ${a.Reference}`, permit_class: cls, status },
        });
      });
  },
  'North Carolina': async () => {
    const wb = await readWorkbook(Buffer.from(await get('https://files.nc.gov/deq/Air%20Quality/permits/aapa_reports/all_permitted.xlsx', { ...opt, binary: true })));
    const rows = wb[0]?.data ?? [];
    const h = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() === 'SIC') && r.some((c) => /permit #/i.test(String(c ?? ''))));
    if (h < 0) throw new Error('North Carolina permit list: header row not found');
    // only the facility and permit columns are read; the contact-person columns to their right are never touched
    const col = (label) => rows[h].findIndex((c) => String(c ?? '').trim().toLowerCase() === label);
    const C = { name: col('facility name'), id: col('facility id'), addr: col('facility address line 1'), city: col('facility city'), county: col('county'), lat: col('latitude'), lon: col('longitude'), sic: col('sic'), permit: col('permit #'), link: col('link to latest permit (if avail)'), cls: col('permit class'), issued: col('issue date') };
    const out = [];
    for (const r of rows.slice(h + 1)) {
      const name = clean(r[C.name]);
      if (!name || !(String(r[C.sic] ?? '').trim() === '7374' || DC_RE.test(name))) continue; // SIC 7374: data processing
      const permit = clean(r[C.permit]);
      const first = /R00$/.test(permit ?? '');
      out.push(
        makeSignal(SRC, `nc|${r[C.id]}|${permit}`, {
          type: 'air_permit',
          date: cellDate(r[C.issued]),
          title: `${name}: North Carolina air permit ${permit} issued (${clean(r[C.cls])?.toLowerCase() ?? 'class not stated'}${first ? ', first permit for this facility' : ''})`,
          url: clean(r[C.link]) ?? 'https://www.deq.nc.gov/about/divisions/air-quality/air-quality-permitting/active-air-permit-applications-status-reports-aapa',
          lat: r[C.lat],
          lon: r[C.lon],
          address: clean(r[C.addr]),
          city: clean(r[C.city]),
          county: clean(r[C.county]),
          state: 'NC',
          orgs: holder(name),
          facts: { site_name: name, permit_no: `NC DAQ ${permit}`, permit_class: clean(r[C.cls]), facility_id: clean(r[C.id]), status: 'active permit' },
        }),
      );
    }
    return out;
  },
  'New Jersey': async () => {
    const where = "NAICS_CODE LIKE '518210%' OR SIC_CODE LIKE '7374%' OR UPPER(FACILITY_NAME) LIKE '%DATA CENT%' OR UPPER(FACILITY_NAME) LIKE '%DATA CTR%' OR UPPER(FACILITY_NAME) LIKE '%DATACENT%'";
    const feats = await arcgis('https://mapsdep.nj.gov/arcgis/rest/services/Features/Environmental_NJEMS/MapServer/15', where, 'PREF_ID_NUM,FACILITY_NAME,ADDRESS,CITY,FACILITY_TYPE,NAICS_CODE');
    return feats
      // the industry code alone also catches payroll processors, labs and hospitals, so the name must say data center or be a known operator
      .filter((f) => isDataCenter(f.attributes.FACILITY_NAME))
      .map((f) => {
        const a = f.attributes;
        const name = tidy(a.FACILITY_NAME);
        const town = clean(String(a.CITY ?? '').replace(/\s+(twp|boro|town|village)$/i, '').replace(/^(?!atlantic|jersey|union|ocean)(.*)\s+city$/i, '$1'));
        return makeSignal(SRC, `nj|${a.PREF_ID_NUM}`, {
          type: 'air_permit',
          date: null, // the register gives no dates
          title: `${name}: New Jersey permitted air facility ${a.PREF_ID_NUM} (${clean(a.FACILITY_TYPE)?.toLowerCase() ?? 'class not stated'} source)`,
          url: 'https://gisdata-njdep.opendata.arcgis.com/',
          lat: f.geometry?.y,
          lon: f.geometry?.x,
          address: a.ADDRESS ? titleCase(clean(a.ADDRESS)) : null,
          city: town,
          state: 'NJ',
          orgs: holder(name),
          facts: { site_name: name, permit_no: `NJDEP air program interest ${a.PREF_ID_NUM}`, permit_class: clean(a.FACILITY_TYPE), naics: clean(a.NAICS_CODE) },
        });
      });
  },
  Florida: async () => {
    const feats = await arcgis('https://ca.dep.state.fl.us/arcgis/rest/services/OpenData/ARMS/MapServer/0', "SIC='7374' OR UPPER(NAME) LIKE '%DATA CENT%'", 'AIRS_ID,NAME,OWNER,STREET,CITY,STATUS,SIC,FACILITY_TYPE,NOX_POT_TONS,DOCUMENTS');
    return feats
      .filter((f) => !/inactive|closed|shut/i.test(f.attributes.STATUS ?? ''))
      .map((f) => {
        const a = f.attributes;
        const name = tidy(a.NAME);
        const owner = orgOnly(titleCase(clean(a.OWNER) ?? ''));
        const nox = num(a.NOX_POT_TONS);
        return makeSignal(SRC, `fl|${a.AIRS_ID}`, {
          type: 'air_permit',
          date: null, // the register gives no dates
          title: `${name}: Florida air facility ${a.AIRS_ID} (${clean(a.STATUS)?.toLowerCase() ?? 'status not stated'}${nox ? `, permitted for up to ${nox} tons of nitrogen oxides a year` : ''})`,
          url: clean(a.DOCUMENTS) ?? 'https://geodata.dep.state.fl.us/',
          lat: f.geometry?.y,
          lon: f.geometry?.x,
          address: a.STREET ? titleCase(clean(a.STREET)) : null,
          city: a.CITY ? titleCase(clean(a.CITY)) : null,
          state: 'FL',
          orgs: owner ? [{ name: owner, role: 'owner' }] : [],
          facts: { site_name: name, permit_no: `Florida ARMS ${a.AIRS_ID}`, status: clean(a.STATUS)?.toLowerCase(), facility_type: clean(a.FACILITY_TYPE)?.toLowerCase(), nox_potential_tpy: nox },
        });
      });
  },
};

export const meta = {
  id: SRC,
  name: 'State air-permit registers (Oregon, North Carolina, New Jersey, Florida)',
  publisher: 'Oregon DEQ, North Carolina DEQ Division of Air Quality, New Jersey DEP and Florida DEP',
  kind: "Four state environment agencies' public registers of permitted air sources (three map layers and one spreadsheet).",
  url: 'https://www.deq.state.or.us/msd/profilerreports/',
  cadence: 'weekly',
  geography: 'Oregon, North Carolina, New Jersey, Florida',
  what: 'Air permits held by data centers for their backup generators: the facility, permit number and class, address, and (North Carolina only) the issue date. Oregon and North Carolina issue a separate permit for each campus or phase.',
  license: 'State public records. Only facility and permit fields are read; agency staff and facility contact columns are not requested or stored.',
  registry: ['or_deq_traacs_air_sources', 'nc_deq_daq_air_permit_applications', 'nj_dep_air_permitted_facilities', 'fl_dep_arms_air_facilities'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [state, fn] of Object.entries(FEEDS)) {
    try {
      const got = await fn();
      counts[state] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${state} (${String(e.message).slice(0, 50)})`);
    }
  }
  log(`${JSON.stringify(counts)}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no register answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Registers that did not answer: ${failed.join('; ')}` : null };
}
