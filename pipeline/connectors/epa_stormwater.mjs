// Construction stormwater notices, nationally. A builder must file one before disturbing an acre of
// ground. Two EPA systems are read: ICIS-NPDES (state general-permit coverages, via ECHO) and EPA's
// own construction permit system (states where EPA is the permitting authority, plus Illinois and Utah).
import { get, getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { clean, num, isoDate, titleCase, DC_RE, STATES, isCrypto } from '../lib/util.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';

const ECHO = 'https://echodata.epa.gov/echo/cwa_rest_services';
const CGP = 'https://permitsearch.epa.gov/epermit-search/api/public/v1/cgp/search/form/paginated';
const TERMS = ['DATA CENTER', 'DATACENTER'];
// kept out of the ECHO pass because a richer feed already carries them
const ELSEWHERE = /^(VAR10|UTRC|ILR10|NMR10|MAR10|IDR10)/;
// ECHO's name search is loose: in Arizona it returns every construction coverage in the county
// (housing tracts, road works). A row is kept only when its own name says data center, or names a
// known data center operator and does not describe another kind of building.
const DC_ORG_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);
const NOT_DC = /\b(fulfil+ment|warehouse|distribution|logistics|sort(ation)?|delivery|store|retail|office|solar|wind|battery|residential|apartments?|homes?|school|hospital|clinic|hangar|hotel)\b/i;
// A name can say "data center" and still not be a data center building project: a school that is moving its
// server room, a shop with a server room, a car park beside an existing building.
const NOT_A_PROJECT = /\b(elementary|middle|high)\s+school\b|\bschools?\b|\b\w*isd\b|\bstore\b|\bparking\s+lot\b|\blab\b|\bcampus expansion\b|\bsystem control\b/i;
const SCHOOL_BODY = /\bschools?\b|\bcollege district\b|\bcommunity college\b|\b\w*isd\b|\bdepartment of education\b/i;
// Miners that file under a plain "data center" name.
const MINER = /\b(marathon digital|mara holdings|bitdeer|bitmain|riot platforms|cleanspark)\b/i;

/**
 * Why a stormwater notice is left out even though its name matched, or null to keep it. Pure.
 * @param {string} siteName  the project name on the notice
 * @param {string|null} permittee  the organisation on the notice
 * @param {string|null} state  two-letter code
 */
export function notAProject(siteName, permittee, state) {
  if (state && !STATES[String(state).toUpperCase()]) return 'outside the fifty states';
  if (isCrypto(siteName) || MINER.test(`${siteName} ${permittee ?? ''}`) || /\bcrypto|\bbitcoin|\bblockchain/i.test(permittee ?? '')) return 'crypto mine';
  if (NOT_A_PROJECT.test(siteName) || SCHOOL_BODY.test(permittee ?? '')) return 'another kind of building';
  return null;
}

/**
 * Some permittee fields carry a contact's name in front of the company ("Jane Roe Acme Group" on the site
 * "Acme Group - Miles City"). When the end of the permittee repeats the start of the site name, keep only that part.
 */
export function permitteeOrg(permittee, siteName) {
  const p = clean(permittee);
  if (!p) return null;
  const words = p.split(' ');
  const site = ` ${String(siteName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  for (let i = 2; i < words.length && i <= 3; i++) { // a first and last name, with or without a middle name
    const tail = words.slice(i).join(' ');
    const lead = words.slice(0, i);
    const key = tail.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (key.length >= 5 && site.startsWith(` ${key} `) && lead.every((w) => /^[A-Za-z.'-]+$/.test(w))) return orgOnly(tail);
  }
  return orgOnly(p);
}

export const meta = {
  id: 'epa_stormwater',
  name: 'Construction stormwater notices (national)',
  publisher: 'US Environmental Protection Agency (ECHO and the construction general permit system)',
  kind: "Federal permit database, searched through the EPA's public API.",
  url: 'https://echo.epa.gov/facilities/facility-search?mediaSelected=cwa',
  cadence: 'weekly',
  geography: 'United States',
  what: 'Construction stormwater coverage for projects named as data centers: site, acres disturbed, planned dates and the operator on the notice (often the general contractor).',
  license: 'US government work. Contact names, e-mails and phone numbers in the source are not collected.',
  registry: ['epa_echo_cwa_name_datacenter', 'epa_cgp_enoi_search'],
};

const cgpBody = (term, start) =>
  JSON.stringify({
    config: {
      columns: ['issuer', 'npdesId', 'type', 'certifiedDate', 'phase', 'status', 'siteName', 'coverageStatus', 'originalApprovedDate'].map((name) => ({ name, orderable: true })),
      draw: 1,
      length: 100,
      start,
      order: [{ column: 3, dir: 'desc' }],
    },
    criteria: { coverageType: null, projectAddressLine1: null, projectCity: null, projectCounty: null, projectState: null, projectZip: null, issuer: null, coverageStatus: null, submittedDateFrom: '', submittedDateTo: '', tribalIndicator: null, federalIndicator: null, operatorName: null, submissionStatus: null, submissionType: null, npdesId: null, projectSiteName: term, filter: null },
  });

export async function run({ log }) {
  const signals = [];
  const seen = new Set();
  const notes = [];
  const left = {}; // reason -> rows left out

  // ---- EPA construction general permit system ---------------------------------
  let nCgp = 0;
  try {
    const byId = new Map();
    for (const term of ['data center', 'datacenter']) {
      for (let start = 0; start < 1000; start += 100) {
        const j = await getJson(CGP, { method: 'POST', body: cgpBody(term, start), headers: { 'Content-Type': 'application/json' }, ttlHours: 24 * 3, timeoutMs: 60000, gapMs: 1500 });
        for (const d of j.data ?? []) {
          if (!byId.has(d.npdesId)) byId.set(d.npdesId, []);
          byId.get(d.npdesId).push(d);
        }
        if ((j.data ?? []).length < 100) break;
      }
    }
    for (const [id, forms] of byId) {
      forms.sort((a, b) => String(a.certifiedDate).localeCompare(String(b.certifiedDate)));
      const d = forms[forms.length - 1];
      const site = d.projectSiteInformation ?? {};
      const why = notAProject(clean(site.siteName) ?? '', clean(d.operatorInformation?.operatorName), clean(site.siteAddress?.stateCode));
      if (why) {
        seen.add(id);
        left[why] = (left[why] ?? 0) + 1;
        continue;
      }
      const op = permitteeOrg(d.operatorInformation?.operatorName, site.siteName); // organisations only
      const acres = num(site.siteAreaDisturbed);
      const ended = /terminat/i.test(`${d.coverageStatus} ${d.submissionType}`);
      seen.add(id);
      nCgp++;
      signals.push(
        makeSignal('epa_stormwater', `cgp|${id}`, {
          type: 'stormwater',
          date: isoDate(forms[0].certifiedDate),
          title: `${clean(site.siteName)}: construction stormwater notice ${id}${acres ? `, ${acres} acres disturbed` : ''}${op ? `, operator ${op}` : ''}`,
          url: 'https://permitsearch.epa.gov/epermit-search/ui/search/cgp',
          lat: site.siteLocation?.latitude,
          lon: site.siteLocation?.longitude,
          address: clean(site.siteAddress?.address1),
          city: clean(site.siteAddress?.city),
          county: clean(site.siteAddress?.county),
          state: clean(site.siteAddress?.stateCode),
          orgs: op ? [{ name: op, role: 'applicant' }] : [],
          facts: { site_name: clean(site.siteName), permit_no: id, disturbed_acres: acres, work_start: site.siteProjectStart ?? null, work_end: site.siteProjectEnd ?? null, status: ended ? 'coverage terminated' : clean(d.coverageStatus)?.toLowerCase() },
        }),
      );
    }
  } catch (e) {
    notes.push(`EPA construction permit system did not answer (${String(e.message).slice(0, 60)})`);
  }

  // ---- ECHO: state coverages in ICIS-NPDES -------------------------------------
  let nEcho = 0;
  let nOther = 0;
  const book = await loadOrgBook();
  // Operators that build nothing but data centers name coverages by site code ("Aligned PHX06", "Vantage AZ3 Substation").
  const SITE_CODE = /^(aligned( energy)?|qts|cyrusone|equinix|edgecore|novva|databank|cloudhq|yondr)\b|^(vantage|stack|compass)\s+(az|ca|va|tx|oh|wa|phx|dfw|iad|atl|ord|chi|slc|mclaren)/i;
  const isDataCenter = (name) => DC_RE.test(name) || (!NOT_DC.test(name) && (SITE_CODE.test(name.trim()) || book.mentions(name).some((o) => DC_ORG_TYPES.has(o.type))));
  for (const term of TERMS) {
    try {
      const q = await getJson(`${ECHO}.get_facilities?output=JSON&p_fn=${encodeURIComponent(term)}&responseset=5000`, { ttlHours: 24 * 3, timeoutMs: 90000 });
      const qid = q?.Results?.QueryID;
      if (!qid) throw new Error('no query id');
      const csv = await get(`${ECHO}.get_download?output=CSV&qid=${qid}&qcolumns=1,2,3,4,5,7,8,13,22,23,24,26,27,31,48,53,56,57,58,59,60,61,99`, { ttlHours: 24 * 3, timeoutMs: 120000 });
      for (const r of parseCsv(csv)) {
        const id = clean(r.SourceID);
        if (!id || seen.has(id) || ELSEWHERE.test(id)) continue;
        if (!/general permit/i.test(r.CWPPermitTypeDesc ?? '')) continue; // individual discharge permits are operations, not construction
        if (!isDataCenter(`${r.CWPName ?? ''} ${r.FacName ?? ''}`)) {
          nOther++;
          continue;
        }
        const why = notAProject(clean(r.CWPName) ?? '', clean(r.PermitName), clean(r.CWPState));
        if (why) {
          seen.add(id);
          left[why] = (left[why] ?? 0) + 1;
          continue;
        }
        seen.add(id);
        const ended = /terminat|expired/i.test(r.CWPPermitStatusDesc ?? '');
        const start = isoDate(r.CWPEffectiveDate) ?? isoDate(r.CWPIssueDate);
        const end = isoDate(r.CWPTerminationDate);
        const long = start && end && (new Date(end) - new Date(start)) / 86400e3 > 365;
        const op = permitteeOrg(r.PermitName, r.CWPName);
        const name = titleCase(clean(r.CWPName) ?? '');
        nEcho++;
        signals.push(
          makeSignal('epa_stormwater', `echo|${id}`, {
            type: 'stormwater',
            stage: ended && long ? 'S6' : null,
            date: start,
            title: `${name}: construction stormwater coverage ${id}${op ? `, permittee ${op}` : ''}${ended ? ' (coverage ended)' : ''}`,
            url: `https://echo.epa.gov/detailed-facility-report?fid=${id}`,
            lat: r.FacLat,
            lon: r.FacLong,
            address: titleCase(clean(r.CWPStreet) ?? '') || null,
            city: /^unknown$/i.test(clean(r.CWPCity) ?? '') ? null : titleCase(clean(r.CWPCity) ?? '') || null,
            // ECHO's county text is unreliable (an Arizona row can say "Tulsa"). With coordinates, the county is read from the map instead.
            county: r.FacLat && r.FacLong ? null : titleCase(clean(r.FacCountyName) ?? '') || null,
            state: clean(r.CWPState),
            orgs: op ? [{ name: op, role: 'applicant' }] : [],
            facts: { site_name: name, permit_no: id, status: ended ? `coverage ended${end ? ` ${end}` : ''}` : clean(r.CWPPermitStatusDesc)?.toLowerCase() },
          }),
        );
      }
    } catch (e) {
      notes.push(`ECHO search "${term}" failed (${String(e.message).slice(0, 60)})`);
    }
  }
  log(`${nCgp} notices from the EPA construction permit system, ${nEcho} state coverages from ECHO (${nOther} rows returned by the search were not data centers and were dropped)${Object.keys(left).length ? `; left out: ${Object.entries(left).map(([k, v]) => `${v} ${k}`).join(', ')}` : ''}`);
  if (!signals.length) throw new Error(notes.join('; ') || 'no records');
  return { signals, note: notes.join('; ') || null };
}
