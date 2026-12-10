// Georgia Power's quarterly "Large Load Economic Development Report", filed with the Georgia Public
// Service Commission in docket 55378. The public version lists every large project in the utility's
// pipeline with its segment, stage, MW and first in-service date, but withholds the name, city, county
// and coordinates. So each row is a real project that can only be placed in Georgia, not in a county.
// The utility reports data centers and crypto mining as one segment ("Data Center/Crypto").
import { unzipSync } from 'fflate';
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { readWorkbook, col, cellDate } from '../lib/xlsx.mjs';
import { clean, num, isoDate } from '../lib/util.mjs';

const DOCKET = 55378;
const DOCKET_PAGE = `https://psc.ga.gov/search/facts-docket/?docketId=${DOCKET}`;
const DOCKET_API = `https://psc.ga.gov/search/service-facts-docket/?docketId=${DOCKET}&sortDirection=desc&sortColumn=documentId&searchText=&pageSize=50&pageNumber=1`;
const DOC_PAGE = (id) => `https://psc.ga.gov/search/facts-document/?documentId=${id}`;
const FILE = (path) => `https://services.psc.ga.gov/api/v1/External/Public/Get/Document/DownloadFile/${path}`;
// The report this connector was first checked against (Q3 2026, filed 2026-11-16); used if the docket list cannot be read.
const KNOWN = { documentId: 229481, file: '229481/110424', filed: '2026-11-16', quarter: 'Q3 2026' };
const REPORT_RE = /(large|lg)\s+load\s+econ/i;

export const meta = {
  id: 'ga_power_large_load',
  name: 'Georgia Power large-load pipeline report',
  publisher: 'Georgia Power Company, filed at the Georgia Public Service Commission',
  kind: "A utility's quarterly report to its state regulator (Excel inside a ZIP), downloaded from the regulator's docket.",
  url: DOCKET_PAGE,
  cadence: 'quarterly',
  geography: 'Georgia',
  what: 'Every large project asking Georgia Power for electricity: segment (data center or crypto), stage, MW and first in-service date. The utility withholds the project name, city and county, so each row is placed in Georgia only.',
  license: 'Public record of the Georgia PSC; identity fields redacted by the filer.',
  registry: ['georgia_power_large_load_report', 'ga_psc_large_load_report', 'ga_psc_docket_api'],
};

/** Newest quarterly report in the docket: { documentId, file, filed, quarter }. */
async function latestReport(log) {
  try {
    const raw = await get(DOCKET_API, { headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' }, ttlHours: 20, validate: (t) => String(t).trim().startsWith('{') });
    const items = (JSON.parse(raw).resultsItems ?? [])
      .filter((r) => r.hasAttachment && REPORT_RE.test(r.description ?? '') && /georgia power/i.test((r.companyDetailsVm ?? []).map((c) => c.companyName).join(' ')))
      .sort((a, b) => String(b.filedDate).localeCompare(String(a.filedDate)));
    for (const it of items.slice(0, 2)) {
      const page = await get(DOC_PAGE(it.documentId), { ttlHours: 24 * 30 });
      const file = /DownloadFile\/(\d+\/\d+)/.exec(page)?.[1];
      if (!file) continue;
      return { documentId: it.documentId, file, filed: isoDate(it.filedDate), quarter: /Q[1-4]\s*20\d\d/.exec(it.description ?? '')?.[0] ?? null };
    }
  } catch (e) {
    log(`docket list not readable (${e.message}); using the last known report`);
  }
  return KNOWN;
}

/**
 * Sheet rows as objects. The Main sheet repeats some headers in a "Change in" block on the right
 * (Announced Load, Project Stage, ...), so the FIRST column with a given header wins.
 */
function firstWins(data, mustHave) {
  const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const h = data.findIndex((r) => mustHave.every((m) => r.some((c) => norm(c).toLowerCase().includes(m.toLowerCase()))));
  if (h < 0) throw new Error(`header row not found (wanted ${mustHave.join(', ')})`);
  const head = data[h].map(norm);
  return data.slice(h + 1).filter((r) => r && r.some((c) => c !== null && c !== '')).map((r) => {
    const o = {};
    head.forEach((k, i) => {
      if (k && !(k in o)) o[k] = r[i] ?? null;
    });
    return o;
  });
}

const yearOf = (v) => (v instanceof Date ? v.getUTCFullYear() : /20\d\d/.exec(String(v ?? ''))?.[0]) ?? null;

export async function run({ log }) {
  const rep = await latestReport(log);
  const zip = await get(FILE(rep.file), { binary: true, ttlHours: 24 * 5, timeoutMs: 120000, validate: (b) => b[0] === 0x50 && b[1] === 0x4b });
  const files = unzipSync(zip);
  const xname = Object.keys(files).find((k) => /\.xlsx$/i.test(k));
  if (!xname) throw new Error('no workbook inside the report ZIP');
  const quarter = rep.quarter ?? /Q[1-4]\s*20\d\d/.exec(xname)?.[0] ?? null;
  const wb = await readWorkbook(Buffer.from(files[xname]));
  const main = wb.find((s) => /^main$/i.test(s.sheet.trim())) ?? wb[0];
  const rows = firstWins(main.data, ['Segment', 'Project Stage']);
  const url = DOC_PAGE(rep.documentId);

  // "Projects Added" gives the day each new project entered the pipeline. Names are redacted, so a new
  // row in Main is matched to it only when its MW is unique on both sides; otherwise the filing date is used.
  const added = new Map();
  const addSheet = wb.find((s) => /projects added/i.test(s.sheet));
  if (addSheet) {
    try {
      for (const r of firstWins(addSheet.data, ['Announced Load', 'Created'])) {
        const mw = num(col(r, 'Announced Load'));
        const d = cellDate(col(r, 'Created'));
        if (mw && d) added.set(mw, added.has(mw) ? null : d);
      }
    } catch { /* sheet shape changed: fall back to the filing date */ }
  }
  const isDc = (r) => /data\s*cent/i.test(clean(col(r, 'Segment')) ?? '');
  const newMw = new Map();
  for (const r of rows) if (isDc(r) && clean(col(r, 'New Project'))) newMw.set(num(col(r, 'Announced Load')), (newMw.get(num(col(r, 'Announced Load'))) ?? 0) + 1);

  const signals = [];
  let other = 0;
  let totalMw = 0;
  rows.forEach((r, i) => {
    const segment = clean(col(r, 'Segment'));
    const stage = clean(col(r, 'Project Stage'))?.replace(/\*+$/, '') ?? null;
    const mw = num(col(r, 'Announced Load'));
    if (!segment || !mw) return;
    if (!isDc(r)) {
      other++;
      return;
    }
    const crypto = /crypto/i.test(segment);
    const isNew = !!clean(col(r, 'New Project'));
    const created = isNew && newMw.get(mw) === 1 ? (added.get(mw) ?? null) : null;
    const inService = col(r, 'In Service Date') ?? col(r, 'Initial Service Date');
    const inServiceIso = inService instanceof Date ? cellDate(inService) : clean(inService);
    const territory = clean(col(r, 'Territory'));
    // first year with load and first year at full load, read from the yearly ramp columns
    const ramp = Object.keys(r).filter((k) => /^20\d\d$/.test(k)).map((k) => [k, num(r[k])]).filter(([, v]) => v !== null);
    const firstYear = ramp.find(([, v]) => v > 0)?.[0] ?? null;
    const fullYear = ramp.find(([, v]) => v >= mw)?.[0] ?? null;
    const kind = crypto ? 'data center or crypto' : 'data center';
    totalMw += mw;
    signals.push(
      makeSignal('ga_power_large_load', `${quarter ?? rep.filed}|${i}|${mw}|${stage}`, {
        type: 'large_load',
        date: created ?? rep.filed,
        title: `Georgia Power pipeline${quarter ? ` (${quarter} report)` : ''}: ${mw} MW ${kind} project, stage "${stage ?? 'not stated'}"${yearOf(inService) ? `, first service ${yearOf(inService)}` : ''}; name and location withheld`,
        url,
        state: 'GA',
        orgs: [{ name: 'Georgia Power', role: 'utility' }],
        facts: {
          mw,
          mw_basis: 'utility_request',
          utility: 'Georgia Power',
          status: stage,
          in_service: inServiceIso,
          first_load_year: firstYear,
          full_load_year: fullYear,
          territory: territory ? `${territory.toLowerCase()} Georgia Power's assigned territory` : null,
          new_this_quarter: isNew || undefined,
          end_use: crypto ? 'data center or crypto mining (the utility reports them as one segment)' : 'data center',
          facility_type: clean(col(r, 'Facility Type')) ?? clean(col(r, 'Class')),
          report: quarter,
          location: 'withheld by the utility (Georgia)',
          grid_only: true,
        },
      }),
    );
  });
  log(`${signals.length} data-center/crypto projects, ${Math.round(totalMw).toLocaleString('en-US')} MW, from the ${quarter ?? rep.filed} report (${other} other large loads skipped)`);
  return { signals, note: `${signals.length} projects in the data center/crypto segment (${Math.round(totalMw).toLocaleString('en-US')} MW) in the ${quarter ?? ''} report; names and counties are redacted, so rows are placed in Georgia only` };
}
