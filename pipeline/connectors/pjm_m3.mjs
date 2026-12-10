// PJM "M-3" supplemental-project needs: transmission owners must present every local need to stakeholders.
// A growing share read "customer has requested a new substation to serve a data center in X County, N MW".
// These appear months to years before the campus is public. The customer is not named, so they are
// shown as power demand by county and listed against nearby sites.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { readWorkbook, sheetObjects, col, cellDate } from '../lib/xlsx.mjs';
import { countyByName, loadCounties } from '../lib/geo.mjs';
import { DC_RE, clean, num, isoDate, STATE_BY_NAME } from '../lib/util.mjs';

const TEAC = 'https://www.pjm.com/committees-and-groups/committees/teac';

// Transmission owner → states it serves, most likely first (used only when the text names a county without a state).
const TO = {
  DOM: { name: 'Dominion Energy Virginia', states: ['VA', 'NC'] },
  AEP: { name: 'American Electric Power', states: ['OH', 'IN', 'VA', 'WV', 'KY', 'MI', 'TN'] },
  ComEd: { name: 'ComEd', states: ['IL'] },
  COMED: { name: 'ComEd', states: ['IL'] },
  PSEG: { name: 'PSE&G', states: ['NJ'] },
  PPL: { name: 'PPL Electric Utilities', states: ['PA'] },
  PECO: { name: 'PECO', states: ['PA'] },
  BGE: { name: 'Baltimore Gas and Electric', states: ['MD'] },
  PEPCO: { name: 'Pepco', states: ['MD', 'DC'] },
  DPL: { name: 'Delmarva Power', states: ['DE', 'MD', 'VA'] },
  ACE: { name: 'Atlantic City Electric', states: ['NJ'] },
  JCPL: { name: 'Jersey Central Power & Light', states: ['NJ'] },
  METED: { name: 'Met-Ed', states: ['PA'] },
  PENELEC: { name: 'Penelec', states: ['PA'] },
  APS: { name: 'Allegheny Power (FirstEnergy)', states: ['PA', 'WV', 'MD', 'VA'] },
  ATSI: { name: 'American Transmission Systems (FirstEnergy)', states: ['OH', 'PA'] },
  DEOK: { name: 'Duke Energy Ohio / Kentucky', states: ['OH', 'KY'] },
  DAYTON: { name: 'AES Ohio', states: ['OH'] },
  DAY: { name: 'AES Ohio', states: ['OH'] },
  DLCO: { name: 'Duquesne Light', states: ['PA'] },
  EKPC: { name: 'East Kentucky Power Cooperative', states: ['KY'] },
  OVEC: { name: 'Ohio Valley Electric', states: ['OH', 'IN'] },
  UGI: { name: 'UGI Utilities', states: ['PA'] },
  NEET: { name: 'NextEra Energy Transmission', states: ['IL'] },
};
const ABBR = { VA: 'VA', MD: 'MD', OH: 'OH', PA: 'PA', NJ: 'NJ', IL: 'IL', IN: 'IN', KY: 'KY', WV: 'WV', NC: 'NC', DE: 'DE', MI: 'MI', TN: 'TN', DC: 'DC' };

// Towns the needs name without a county. Town → county is plain geography, listed here so it is inspectable.
const TOWNS = {
  'Boydton|VA': 'Mecklenburg', 'La Crosse|VA': 'Mecklenburg', 'Chase City|VA': 'Mecklenburg', 'South Hill|VA': 'Mecklenburg', 'Clarksville|VA': 'Mecklenburg',
  'Manassas|VA': 'Prince William', 'Gainesville|VA': 'Prince William', 'Bristow|VA': 'Prince William', 'Haymarket|VA': 'Prince William',
  'Ashland|VA': 'Hanover', 'Stafford|VA': 'Stafford', 'Spotsylvania|VA': 'Spotsylvania', 'Fredericksburg|VA': 'Spotsylvania', 'Petersburg|VA': 'Dinwiddie',
  'Virginia Beach|VA': 'Virginia Beach', 'Appomattox|VA': 'Appomattox', 'Herndon|VA': 'Fairfax', 'Remington|VA': 'Fauquier', 'Ashburn|VA': 'Loudoun',
  'Sterling|VA': 'Loudoun', 'Leesburg|VA': 'Loudoun', 'Chantilly|VA': 'Fairfax', 'Culpeper|VA': 'Culpeper', 'Warrenton|VA': 'Fauquier',
  'Plain City|OH': 'Madison', 'Piqua|OH': 'Miami', 'New Albany|OH': 'Licking', 'Hilliard|OH': 'Franklin', 'Columbus|OH': 'Franklin', 'Dublin|OH': 'Franklin',
  'New Carlisle|IN': 'St. Joseph', 'Granger|IN': 'St. Joseph', 'Fort Wayne|IN': 'Allen',
  'Kenilworth|NJ': 'Union', 'Secaucus|NJ': 'Hudson', 'Elk Grove|IL': 'Cook', 'Elk Grove Village|IL': 'Cook', 'Itasca|IL': 'DuPage', 'Aurora|IL': 'Kane',
};

function place(text, to) {
  // "in Prince William County, VA" · "in Loudoun County, Virginia" · "in Licking County"
  const re = /\b(?:in|of|near|at)\s+(?:the\s+)?((?:[A-Z][A-Za-z.'-]+\s){1,3})County(?:,?\s+(Virginia|Maryland|Ohio|Pennsylvania|New Jersey|Illinois|Indiana|Kentucky|West Virginia|North Carolina|Delaware|Michigan|[A-Z]{2})\b)?/g;
  let m;
  while ((m = re.exec(text))) {
    const county = m[1].trim().replace(/^(the|a|an)\s+/i, '');
    let st = m[2] ? (ABBR[m[2]] ?? STATE_BY_NAME[m[2].toLowerCase()]) : null;
    if (!st) st = (to?.states ?? []).find((s) => countyByName(s, county)) ?? null;
    if (st && countyByName(st, county)) return { county, state: st };
  }
  // Virginia independent cities and a few common city-only mentions
  const city = /\bin (?:the )?City of ([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+)?),?\s*(VA|Virginia)\b/.exec(text);
  if (city && countyByName('VA', city[1])) return { county: city[1], state: 'VA' };
  // "in Stafford VA" · "at Boydton, VA" · "in the Secaucus area" · "in Manassas"
  const tre = /\b(?:in|at|near)\s+(?:the\s+)?([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)(?:,?\s+(VA|OH|IN|NJ|IL|PA|MD|KY|WV|NC))?/g;
  while ((m = tre.exec(text))) {
    for (const st of m[2] ? [m[2]] : (to?.states ?? [])) {
      const county = TOWNS[`${m[1]}|${st}`];
      if (county && countyByName(st, county)) return { county, state: st, town: m[1] };
    }
  }
  return null;
}

export const meta = {
  id: 'pjm_m3',
  name: 'PJM local transmission needs (M-3) naming data centers',
  publisher: 'PJM Interconnection',
  kind: "The grid operator's planning-committee spreadsheet (Excel) of needs filed by utilities.",
  url: TEAC,
  cadence: 'monthly',
  geography: 'PJM (13 states and DC)',
  what: 'Transmission owners’ statements of need for new substations and lines to serve data-center load: county, MW and requested in-service date, often before the campus is public.',
  license: 'PJM stakeholder meeting material; attribute PJM. No open licence.',
  registry: ['pjm_m3_needs_status'],
};

export async function run({ log }) {
  await loadCounties();
  const html = await get(TEAC, { ttlHours: 20, timeoutMs: 60000 });
  const links = [...html.matchAll(/href="([^"]*m-3-process-needs-status[^"]*\.xlsx)"/gi)].map((m) => m[1]);
  if (!links.length) throw new Error('M-3 needs workbook link not found on the TEAC page');
  links.sort().reverse(); // paths carry the meeting date, so the latest sorts first
  const url = new URL(links[0], TEAC).href;
  const buf = await get(url, { binary: true, ttlHours: 24 * 5, timeoutMs: 120000 });
  const wb = await readWorkbook(buf);
  const sheet = wb.find((s) => /tracking/i.test(s.sheet)) ?? wb[0];
  const rows = sheetObjects(sheet.data, ['Need Number', 'Problem Statement']);
  const signals = [];
  let unplaced = 0;
  let withdrawn = 0;
  for (const r of rows) {
    const need = clean(col(r, 'Need Number'));
    const text = clean(col(r, 'Problem Statement')) ?? '';
    const pname = clean(col(r, 'Project Name')) ?? '';
    if (!need || !DC_RE.test(`${text} ${pname}`)) continue;
    if (col(r, 'Withdrawn')) {
      withdrawn++;
      continue;
    }
    const toCode = clean(col(r, 'Transmission Owner')) ?? need.split('-')[0];
    const to = TO[toCode] ?? TO[toCode.toUpperCase()] ?? null;
    const where = place(text, to);
    if (!where) {
      unplaced++;
      continue;
    }
    let mw = num(col(r, 'Total Expected Load'));
    if (!mw) {
      const all = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*MW\b/g)].map((m) => +m[1].replace(/,/g, ''));
      mw = all.length ? Math.max(...all) : null;
    }
    const sub = /substation\s*\(([^)]{2,40})\)/i.exec(text)?.[1] ?? /\(([A-Z][A-Za-z ]{2,30})\)\s*(?:substation|delivery point)/i.exec(text)?.[1] ?? null;
    const inService = isoDate(/in-?service date (?:of|is|for[^.]{0,40}? is)\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(text)?.[1] ?? null);
    const requester = /^([A-Z][A-Za-z&.' ]{1,40}?)\s+(?:has submitted|has requested|submitted|requested)/.exec(text)?.[1] ?? null;
    const orgs = [];
    if (to) orgs.push({ name: to.name, role: 'utility' });
    if (requester && !/^(an?|the|customer|dev|distribution)\b/i.test(requester.trim()) && requester.length > 2 && !/customer|developer|data cent/i.test(requester)) orgs.push({ name: requester.trim(), role: 'utility' });
    signals.push(
      makeSignal('pjm_m3', need, {
        type: 'large_load',
        date: cellDate(col(r, 'Need Meeting')),
        title: `${toCode} need ${need}: ${sub ? `new substation ${sub}` : 'new delivery point'} for data-center load${mw ? `, ${mw} MW` : ''}, ${where.county} County`,
        url,
        county: where.county,
        state: where.state,
        city: where.town ?? null,
        orgs,
        method: 'extracted',
        facts: {
          mw,
          mw_basis: mw ? 'utility_request' : null,
          site_name: sub ? `${sub} substation` : null,
          permit_no: need,
          utility: to?.name ?? toCode,
          in_service: inService,
          status: clean(col(r, 'Status Notes')) ?? (col(r, 'Solution Meeting') ? 'solution presented' : 'need presented'),
          upgrade_id: clean(col(r, 'Upgrade ID')),
          end_use: 'data center',
          quote: text.slice(0, 320),
          grid_only: true,
        },
      }),
    );
  }
  log(`${signals.length} data-center needs placed (${unplaced} without a readable county, ${withdrawn} withdrawn) from ${url.split('/').pop()}`);
  return { signals, note: `${signals.length} needs naming a data center; ${unplaced} could not be placed in a county` };
}
