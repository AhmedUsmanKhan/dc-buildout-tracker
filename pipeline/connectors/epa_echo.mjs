// EPA ECHO: facilities with an air programme record under NAICS 518210 (data processing and hosting).
// Backup generators put most data centers in this list, including ones still planned or being built.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, DC_RE } from '../lib/util.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';

const BASE = 'https://echodata.epa.gov/echo/air_rest_services';

// The industry code (518210) over-includes: insurers, hospitals, a GE office, gas-well pads and a paper mill all
// carry it. A facility is kept only on positive evidence that it is a data center:
//   1. its name says so ("data center", "colocation", "supercomputer", "hosting"), or
//   2. its name is a known data center operator or one of that operator's site codes, or
//   3. its name is a neutral shell-company name and its permit class is synthetic minor or major: a generator
//      fleet large enough to need an emissions cap, which is how hyperscaler shells ("Sidecat LLC") appear.
// A name that states another line of business, or a second industry code for extraction or paper, is left out
// unless rule 1 applies. Small permits under an enterprise or opaque name cannot be confirmed and are left out.
const DC_ORG_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);
const SAYS_DC = /\bdata\s*(cent(er|re)s?|ctrs?|campus|hall|storage)\b|\bcolo(cation)?\b|\bsupercomp|\bhigh performance comput|\bcomputing facility\b|\bhosting\b|\bcloud\b/i;
// Data center operators as they are written in this register, where the alias table does not reach.
const DC_OPERATOR = /^(t5\s?@|clop\b|dcb\b|h5\b|edged\b|colovore\b|compute north\b|vadata\b|sungard availability\b|zayo\b|firstlight fiber\b|apple inc\b|dp facilities\b|digital [a-z ]+\d* llc\b)/i;
// A name that is only a site code: "CMH175 CAMPUS", "STA1", "MSP 4".
const SITE_CODE = /^[A-Z]{3}\s?\d{1,3}(\s+CAMPUS)?$/;
const OTHER_BUSINESS = /\b(oil|gas|production|pad|mill|well|health(care)?|hospitals?|insurance|ins|indemnity|mutual|bank|foods?|water|univ(ersity)?|school|church|watchtower|pharma\w*)\b|\b\d+-\d+H\b/i;
const OTHER_NAICS = /^(21|322)/; // extraction, paper
const SIZED = /synthetic minor|major/i;

/**
 * Why a facility in the data-processing industry code counts as a data center, or null when it cannot be confirmed.
 * Pure: f is {name, naics, permitClass}; book is the organisation table.
 * @returns {'name'|'operator'|'permit size'|null}
 */
export function dataCenterEvidence(f, book) {
  const name = clean(f.name) ?? '';
  if (!name || /\binactive\b/i.test(name)) return null;
  if (DC_RE.test(name) || SAYS_DC.test(name)) return 'name';
  const otherCode = String(f.naics ?? '').split(/\s+/).some((c) => c !== '518210' && OTHER_NAICS.test(c));
  if (otherCode || OTHER_BUSINESS.test(name)) return null;
  if (DC_OPERATOR.test(name) || SITE_CODE.test(name) || book.mentions(name).some((o) => DC_ORG_TYPES.has(o.type))) return 'operator';
  if (SIZED.test(f.permitClass ?? '')) return 'permit size';
  return null;
}

export const meta = {
  id: 'epa_echo',
  name: 'EPA ECHO air facilities (data processing & hosting)',
  publisher: 'US Environmental Protection Agency',
  kind: "Federal compliance database, searched through the EPA's public API.",
  url: 'https://echo.epa.gov/facilities/facility-search?mediaSelected=air',
  cadence: 'weekly',
  geography: 'United States',
  what: 'Sites holding an air permit record as data processing and hosting facilities: name, address, coordinates, operating status and permit class.',
  license: 'US federal government work; public domain. Documented web service; kept to a few requests per refresh.',
  registry: ['epa_echo_air_facilities'],
};

export async function run({ log }) {
  const opt = { ttlHours: 24 * 6, timeoutMs: 120000, gapMs: 2500 };
  const first = await getJson(`${BASE}.get_facilities?output=JSON&p_ncs=518210&responseset=1000`, opt);
  const qid = first?.Results?.QueryID;
  const total = num(first?.Results?.QueryRows) ?? 0;
  if (!qid) throw new Error(`ECHO returned no query id: ${JSON.stringify(first?.Results ?? first).slice(0, 160)}`);
  const book = await loadOrgBook();
  const signals = [];
  const seen = {};
  const kept = [];
  const unconfirmed = [];
  for (let page = 1; page <= Math.ceil(total / 1000) + 1 && page <= 12; page++) {
    const j = await getJson(`${BASE}.get_qid?output=JSON&qid=${qid}&pageno=${page}&responseset=1000`, opt);
    const facs = j?.Results?.Facilities ?? [];
    if (!facs.length) break;
    for (const f of facs) {
      const status = clean(f.AIRStatus) ?? '';
      seen[status] = (seen[status] ?? 0) + 1;
      if (/closed|shutdown|inactive/i.test(status)) continue;
      const basis = dataCenterEvidence({ name: f.AIRName, naics: f.AIRNAICS, permitClass: f.AIRClassification }, book);
      if (!basis) {
        unconfirmed.push(f);
        continue;
      }
      kept.push([f, basis]);
    }
    if (facs.length < 1000) break;
  }
  // A second record under a name already confirmed ("Woodland Caribou LLC", one built and one under construction) is the same operator.
  const confirmedNames = new Set(kept.map(([f]) => clean(f.AIRName)?.toUpperCase()));
  let dropped = 0;
  for (const f of unconfirmed) {
    const n = clean(f.AIRName)?.toUpperCase();
    if (n && confirmedNames.has(n) && !OTHER_BUSINESS.test(n) && !/\binactive\b/i.test(n)) kept.push([f, 'operator']);
    else dropped++;
  }
  for (const [f, basis] of kept) {
    const status = clean(f.AIRStatus) ?? '';
    const planned = /planned/i.test(status);
    const building = /construction/i.test(status);
    signals.push(
      makeSignal('epa_echo', f.SourceID ?? f.RegistryID, {
        type: planned || building ? 'air_permit' : 'facility_registry',
        stage: planned ? 'S3' : building ? 'S5' : 'S6',
        date: null,
        title: `${clean(f.AIRName)}: EPA air facility record, ${status.toLowerCase() || 'status not given'}${f.AIRClassification ? ` (${String(f.AIRClassification).toLowerCase()})` : ''}`,
        url: f.RegistryID ? `https://echo.epa.gov/detailed-facility-report?fid=${f.RegistryID}` : 'https://echo.epa.gov/',
        lat: f.FacLat,
        lon: f.FacLong,
        address: clean(f.AIRStreet),
        city: clean(f.AIRCity),
        county: clean(f.AIRCounty),
        state: clean(f.AIRState),
        orgs: clean(f.AIRName) ? [{ name: clean(f.AIRName).replace(/\s+C\/O\s+.*$/i, ''), role: 'applicant' }] : [],
        facts: { status: status.toLowerCase(), permit_no: clean(f.SourceID), permit_class: clean(f.AIRClassification), programs: clean(f.AIRPrograms), dc_basis: basis },
      }),
    );
  }
  log(`${signals.length} of ${total} facilities kept; ${dropped} open facilities left out because nothing confirms a data center; statuses ${JSON.stringify(seen)}`);
  return { signals };
}
