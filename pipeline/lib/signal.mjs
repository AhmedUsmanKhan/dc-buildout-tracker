// The signal is the unit of evidence: one dated observation from one source.
// Sites are built only from signals, so every site fact traces back to a URL.
import { sha, isoDate, clean, num, inUS } from './util.mjs';
import { orgOnly, TRUSTED_ROLES } from './orgname.mjs';

/**
 * Signal types. `stage` is the lifecycle stage the evidence supports:
 *   S0 rumor · S1 land · S2 entitlement · S3 power & permits · S4 design / site plan
 *   S5 construction · S6 live
 * `official` marks primary public records (vs press or community data).
 * `rank` orders signals when choosing a site's anchor location (lower = more trusted).
 */
export const TYPES = {
  // official filings
  air_permit_pending: { label: 'Air permit application', stage: 'S3', official: true, rank: 1 },
  air_permit: { label: 'Air permit issued', stage: 'S3', official: true, rank: 1 },
  faa_obstruction: { label: 'FAA crane / structure filing', stage: 'S3', official: true, rank: 1 },
  stormwater: { label: 'Construction stormwater notice', stage: 'S3', official: true, rank: 1 },
  large_load: { label: 'Large-load / grid request', stage: 'S3', official: true, rank: 3 },
  env_review: { label: 'Environmental review filing', stage: 'S2', official: true, rank: 2 },
  rezoning: { label: 'Rezoning / land-use application', stage: 'S2', official: true, rank: 2 },
  agenda_item: { label: 'Council / board agenda item', stage: 'S2', official: true, rank: 3 },
  incentive: { label: 'Tax incentive / abatement record', stage: 'S2', official: true, rank: 3 },
  land: { label: 'Land purchase / parcel record', stage: 'S1', official: true, rank: 2 },
  site_plan: { label: 'Site plan / design registration', stage: 'S4', official: true, rank: 1 },
  building_permit_app: { label: 'Building permit application', stage: 'S4', official: true, rank: 1 },
  building_permit: { label: 'Building permit issued', stage: 'S5', official: true, rank: 1 },
  utility_filing: { label: 'Utility / commission filing', stage: 'S3', official: true, rank: 3 },
  power_plant: { label: 'On-site generation filing', stage: 'S3', official: true, rank: 2 },
  corporate_filing: { label: 'SEC / corporate filing', stage: 'S0', official: true, rank: 4 },
  facility_registry: { label: 'EPA facility record', stage: 'S6', official: true, rank: 2 },
  certification: { label: 'Certification / registry listing', stage: 'S4', official: false, rank: 3 },
  // research and community datasets
  tracker_dataset: { label: 'Research dataset entry', stage: null, official: false, rank: 2 },
  osm_construction: { label: 'OpenStreetMap: under construction', stage: 'S5', official: false, rank: 2 },
  osm_existing: { label: 'OpenStreetMap: mapped facility', stage: 'S6', official: false, rank: 3 },
  peering_facility: { label: 'PeeringDB facility (live)', stage: 'S6', official: false, rank: 3 },
  imagery_change: { label: 'Satellite change detected', stage: 'S5', official: false, rank: 5 },
  // press and hiring
  press_release: { label: 'Company announcement', stage: 'S0', official: false, rank: 5 },
  news: { label: 'News article', stage: 'S0', official: false, rank: 6 },
  job_posting: { label: 'Job posting', stage: null, official: false, rank: 7 },
  partner_project: { label: 'Partner / customer project (public)', stage: null, official: false, rank: 4 },
};

export const ROLES = ['owner', 'developer', 'tenant', 'operator', 'applicant', 'sponsor', 'architect', 'mep_engineer', 'civil_engineer', 'engineer', 'contractor', 'subcontractor', 'cooling_oem', 'power_oem', 'utility', 'agency'];

/**
 * Build a normalised signal. Connectors call this; it drops junk and never invents values.
 * @param {string} source  connector id
 * @param {string|number} nativeId  stable id within the source
 * @param {object} f
 */
// Agencies use placeholders such as 0001-01-01 for "no date"; a date before 1990 is treated as missing.
// A date after today is a forecast ("estimated completion 2027"), not an observation, so it is not used as the record's date.
const saneDate = (d) => (d && d >= '1990-01-01' && d <= new Date(Date.now() + 86400e3).toISOString().slice(0, 10) ? d : null);

export function makeSignal(source, nativeId, f) {
  if (!TYPES[f.type]) throw new Error(`Unknown signal type ${f.type} from ${source}`);
  let lat = num(f.lat);
  let lon = num(f.lon);
  if (!inUS(lat, lon)) lat = lon = null;
  // organisations only: every name passes the privacy gate, which drops anything that could be a person
  const orgs = (f.orgs ?? [])
    .map((o) => ({ name: TRUSTED_ROLES.has(o.role) ? clean(o.name) : orgOnly(clean(o.name)), role: o.role }))
    .filter((o) => o.name && o.name.length > 1 && ROLES.includes(o.role));
  const facts = {};
  for (const [k, v] of Object.entries(f.facts ?? {})) {
    if (v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))) facts[k] = v;
  }
  return {
    id: `${source}:${sha(nativeId)}`,
    source,
    type: f.type,
    date: saneDate(isoDate(f.date)),
    title: clean(f.title)?.slice(0, 260) ?? TYPES[f.type].label,
    url: f.url ?? null,
    lat: lat === null ? null : +lat.toFixed(5),
    lon: lon === null ? null : +lon.toFixed(5),
    loc: lat === null ? null : (f.loc ?? 'exact'), // exact | address | city | county
    address: clean(f.address),
    city: clean(f.city),
    county: clean(f.county)?.replace(/\s+(county|parish)$/i, '') ?? null,
    state: f.state ? String(f.state).toUpperCase().slice(0, 2) : null,
    orgs,
    facts, // mw, mw_basis, generators, generator_kw, sqft, acres, cost_usd, height_ft, status, permit_no, site_name, stage, cooling, power_path, tenant_hint, quote
    method: f.method ?? 'stated', // stated (structured field) | extracted (parsed from a document) | inferred
    stage: f.stage ?? null, // optional override of the type's default stage
  };
}
