// NYISO interconnection queue, "Load Projects" sheet: one of the only project-level load queues in the US.
// Data-center requests are flagged by the End-Use code (DAT, DAT-AI; DAT-CM is crypto mining).
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { readWorkbook, sheetObjects, col, cellDate } from '../lib/xlsx.mjs';
import { DC_RE, clean, num } from '../lib/util.mjs';

const URL_XLSX = 'https://www.nyiso.com/documents/20142/1407078/NYISO-Interconnection-Queue.xlsx';

import { loadCounties, countyByName } from '../lib/geo.mjs';
export const meta = {
  id: 'nyiso_load',
  name: 'NYISO load interconnection queue',
  publisher: 'New York ISO',
  kind: "The grid operator's official queue spreadsheet (Excel), posted on its website.",
  url: 'https://www.nyiso.com/interconnections',
  cadence: 'monthly',
  geography: 'New York (and a few PA sites)',
  what: 'Requests to connect large new loads to the New York grid: developer, county, substation, peak MW and target date. Data-center requests are flagged by the ISO.',
  license: 'NYISO public website; attribute NYISO.',
  registry: ['nyiso_interconnection_queue_load_projects'],
};

export async function run({ log }) {
  await loadCounties();
  const buf = await get(URL_XLSX, { binary: true, ttlHours: 20, timeoutMs: 90000 });
  const wb = await readWorkbook(buf);
  const sheet = wb.find((s) => /^load projects$/i.test(s.sheet.trim()));
  if (!sheet) throw new Error('Load Projects sheet not found');
  const rows = sheetObjects(sheet.data, ['Queue Number', 'Developer']);
  const signals = [];
  let other = 0;
  for (const r of rows) {
    const q = clean(col(r, 'Queue Number'));
    const name = clean(col(r, 'Project Name'));
    const use = clean(col(r, 'End-Use')) ?? '';
    const mw = num(col(r, 'Peak MW'));
    if (!q || !/^\d+$/.test(q) || !mw) continue;
    const isDc = /^DAT/i.test(use) || DC_RE.test(name ?? '');
    if (!isDc) {
      other++;
      continue;
    }
    const crypto = /^DAT-CM/i.test(use);
    const status = num(col(r, 'Project Status'));
    const backfeed = clean(col(r, 'Backfeed'));
    const live = backfeed === 'I/S' || status === 14;
    const dev = clean(col(r, 'Developer'));
    const county = clean(col(r, 'County'));
    let state = clean(col(r, 'State')) ?? 'NY';
    // The queue lists Orange & Rockland rows under NJ. Rockland County is in New York.
    if (state !== 'NY' && county && !countyByName(state, county) && countyByName('NY', county)) state = 'NY';
    const utility = clean(col(r, 'CTO'));
    signals.push(
      makeSignal('nyiso_load', q, {
        type: 'large_load',
        date: cellDate(col(r, 'IR Submission')),
        title: `${name ?? 'Load project'}: ${mw} MW load request to NYISO${crypto ? ' (crypto mining)' : ''}, queue ${q}`,
        url: 'https://www.nyiso.com/interconnections',
        county,
        state,
        orgs: [dev && { name: dev, role: 'developer' }, utility && { name: utility, role: 'utility' }].filter(Boolean),
        stage: live ? 'S6' : null,
        facts: {
          mw,
          mw_basis: 'utility_request',
          site_name: name,
          permit_no: `NYISO queue ${q}`,
          poi: clean(col(r, 'Points of Interconnection')),
          utility,
          in_service: live ? null : backfeed,
          status: live ? 'in service' : status ? `NYISO status ${status} of 14` : null,
          end_use: crypto ? 'crypto mining' : /AI/i.test(use) ? 'data center (AI)' : 'data center',
          ai: /AI/i.test(use) || undefined,
          updated: cellDate(col(r, 'Last Updated')),
          grid_only: crypto || undefined, // crypto mines are shown as power demand, not as data-center sites
        },
      }),
    );
  }
  log(`${signals.length} data-center load requests (${other} other loads skipped)`);
  return { signals, note: `${signals.length} data-center load requests; ${other} non-data-center loads skipped` };
}
