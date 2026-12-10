// Virginia DEQ: every air-registered data center in the state, including ones still planned.
// Backup generators need an air permit before they can be installed, so this is an early, official signal.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean } from '../lib/util.mjs';

export const VA_AIR = 'https://gisdata.deq.virginia.gov/arcgis/rest/services/public/EDMA/MapServer/294/query?where=PLA_DATA_CENTER_YN%3D%27Y%27&outFields=*&outSR=4326&f=geojson';

export const meta = {
  id: 'va_deq_air',
  name: 'Virginia DEQ air-registered data centers',
  publisher: 'Virginia Department of Environmental Quality',
  kind: "State regulator's map layer (GIS), kept specifically for data centers.",
  url: 'https://www.deq.virginia.gov/permits/air/issued-air-permits-for-data-centers',
  cadence: 'daily',
  geography: 'Virginia',
  what: 'Every data center with a Virginia air registration: name, address, permit class and whether it is planned, under construction or operating.',
  license: 'Virginia public agency data (DEQ GeoHub terms).',
  registry: ['va_deq_air_sites_datacenter', 'va_deq_planned_air_sites'],
};

export async function run({ log }) {
  const gj = await getJson(VA_AIR, { ttlHours: 20, timeoutMs: 60000 });
  const signals = [];
  const tally = {};
  for (const f of gj.features ?? []) {
    const p = f.properties ?? {};
    const status = clean(p.AIR_OP_STATUS) ?? '';
    tally[status] = (tally[status] ?? 0) + 1;
    if (/shut ?down|closed/i.test(status)) continue;
    const planned = /planned/i.test(status);
    const building = /construction/i.test(status);
    const name = clean(p.PLA_NAME);
    signals.push(
      makeSignal('va_deq_air', p.PLA_REG_NUM, {
        type: planned ? 'air_permit_pending' : 'air_permit',
        stage: planned ? 'S3' : building ? 'S5' : 'S6',
        date: null,
        title: `${name}: Virginia air registration ${p.PLA_REG_NUM}, ${status.toLowerCase()}`,
        url: 'https://www.deq.virginia.gov/permits/air/issued-air-permits-for-data-centers',
        lat: f.geometry?.coordinates?.[1],
        lon: f.geometry?.coordinates?.[0],
        address: /^TBD/i.test(p.FAC_L_ADDR_1 ?? '') ? null : clean(p.FAC_L_ADDR_1),
        city: clean(p.FAC_L_CITY),
        state: 'VA',
        orgs: name ? [{ name, role: 'applicant' }] : [],
        facts: { site_name: name, permit_no: `VA DEQ reg. ${p.PLA_REG_NUM}`, permit_class: clean(p.PCL_STATE_DESC), status: status.toLowerCase() },
      }),
    );
  }
  log(`statuses ${JSON.stringify(tally)}`);
  return { signals };
}
