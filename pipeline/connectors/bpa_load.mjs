// Bonneville Power Administration interconnection queue: "line and load" requests.
// The requestor is usually the local utility acting for an unnamed customer, so these are shown as
// power demand by county (not as data-center sites) unless the request itself says data center.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { readWorkbook, sheetObjects, col, cellDate } from '../lib/xlsx.mjs';
import { clean, num } from '../lib/util.mjs';

const URL_XLSX = 'https://www.bpa.gov/-/media/Aep/transmission-media-documents/InterconnectionQueueOutput.xlsx';
const MIN_MW = 20;
const DC_HINT = /data\s*cent|datacent|hyperscale|server farm|\bcompute\b|\bcloud\b|\bAI\b/i;

export const meta = {
  id: 'bpa_load',
  name: 'BPA large-load interconnection requests',
  publisher: 'Bonneville Power Administration (US DOE)',
  kind: "The federal power agency's own queue spreadsheet (Excel), posted on its website.",
  url: 'https://www.bpa.gov/energy-and-services/transmission/interconnection',
  cadence: 'daily',
  geography: 'Pacific Northwest (OR, WA, ID, MT)',
  what: 'Requests to connect large new loads to the federal grid in the Northwest: county, substation, MW, requested date. The end customer is not named.',
  license: 'US federal government work; public domain.',
  registry: ['bpa_interconnection_queue_line_and_load'],
};

export async function run({ log }) {
  let otherIndustry = 0;
  const buf = await get(URL_XLSX, { binary: true, ttlHours: 20, timeoutMs: 90000 });
  const wb = await readWorkbook(buf);
  const rows = sheetObjects(wb[0].data, ['Request Number', 'Requestor']);
  // BPA leaves State blank on many load rows. Use the state its own queue most often gives that county.
  const tally = {};
  for (const r of rows) {
    const st = clean(r.State);
    const c = clean(r.County);
    if (st && c) ((tally[c] ??= {})[st] = (tally[c][st] ?? 0) + 1);
  }
  const stateFor = (county, text) => {
    const m = /\b(Oregon|Washington|Idaho|Montana)\b/i.exec(text ?? '');
    if (m) return { Oregon: 'OR', Washington: 'WA', Idaho: 'ID', Montana: 'MT' }[m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()];
    const t = tally[county];
    if (!t) return null;
    return Object.entries(t).sort((a, b) => b[1] - a[1])[0][0];
  };
  const signals = [];
  let unplaced = 0;
  for (const r of rows) {
    if (r['Connection Type'] !== 'LL') continue;
    const status = clean(r.Status) ?? '';
    if (/WITHDRAWN|ENERGIZED/i.test(status)) continue;
    const mw = num(col(r, 'Max Summer')) ?? num(col(r, 'Max Winter'));
    if (!mw || mw < MIN_MW) continue;
    const id = clean(r['Request Number']);
    const name = clean(r['Project Name']);
    const requestor = clean(r.Requestor);
    const county = clean(r.County);
    const comments = clean(r.Comments);
    const state = clean(r.State) ?? stateFor(county, `${requestor} ${name}`);
    if (!county || !state) {
      unplaced++;
      continue;
    }
    // A request that names another industry (a mine, a chip plant, a smelter) is not data center demand.
    if (/\b(min(e|ing)|semiconductor|metals?|smelter|hydrogen|pulp|paper|sawmill|irrigation|refiner\w*|fertili[sz]er|steel|alumin\w+|wastewater|battery|solar|wind)\b/i.test(`${name ?? ''} ${requestor ?? ''}`)) {
      otherIndustry++;
      continue;
    }
    const dc = DC_HINT.test(`${name ?? ''} ${comments ?? ''}`);
    signals.push(
      makeSignal('bpa_load', id, {
        type: 'large_load',
        date: cellDate(r['Request Date']),
        title: `${name ?? 'Load request'}: ${mw} MW load request to BPA by ${requestor ?? 'a utility'} (${id})`,
        url: 'https://www.bpa.gov/energy-and-services/transmission/interconnection',
        county,
        state,
        orgs: requestor ? [{ name: requestor, role: 'utility' }] : [],
        facts: {
          mw,
          mw_basis: 'utility_request',
          site_name: name,
          permit_no: `BPA ${id}`,
          poi: clean(col(r, 'Point of Interconnection')),
          utility: requestor,
          in_service: cellDate(col(r, 'Original Requested In-Service')),
          status: status.toLowerCase(),
          end_use: dc ? 'data center (named in the request)' : 'not stated',
          grid_only: true,
        },
      }),
    );
  }
  log(`${signals.length} open load requests of ${MIN_MW} MW or more (${unplaced} without a usable county)`);
  return { signals, note: `${signals.length} open requests ≥ ${MIN_MW} MW; end customer not named by BPA` };
}
