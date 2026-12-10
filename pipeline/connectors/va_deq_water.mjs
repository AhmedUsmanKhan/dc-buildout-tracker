// Virginia Water Protection permits that DEQ itself codes as "Data Center": wetland and stream impacts
// for a campus. An application here usually comes before any building permit.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean } from '../lib/util.mjs';

const URL_Q = 'https://gisdata.deq.virginia.gov/arcgis/rest/services/public/EDMA/MapServer/192/query?where=VWP_ACTIVITY_TYPE%3D%27Data%20Center%27&outFields=*&outSR=4326&f=geojson';

export const meta = {
  id: 'va_deq_water',
  name: 'Virginia water protection permits (data centers)',
  publisher: 'Virginia Department of Environmental Quality',
  kind: "State regulator's map layer (GIS) of permits and applications.",
  url: 'https://www.deq.virginia.gov/permits/water/wetlands-streams-vwp',
  cadence: 'weekly',
  geography: 'Virginia',
  what: 'Wetland and stream impact permits for data center campuses, with the project name and whether it is an application or an active permit.',
  license: 'Virginia public agency data (DEQ GeoHub terms).',
  registry: ['va_deq_vwp_individual_permits'],
};

export async function run() {
  const gj = await getJson(URL_Q, { ttlHours: 24 * 3, timeoutMs: 60000 });
  const signals = [];
  for (const f of gj.features ?? []) {
    const p = f.properties;
    const cls = clean(p.VWP_CLASSIFICATION) ?? '';
    const yr = /^(\d{2})-/.exec(p.PERMIT_NO ?? '')?.[1];
    signals.push(
      makeSignal('va_deq_water', p.PERMIT_NO, {
        type: 'env_review',
        stage: /history/i.test(cls) ? 'S6' : null,
        date: null,
        title: `${clean(p.FAC_NAME)}: Virginia water protection permit ${p.PERMIT_NO} (${cls.toLowerCase()})`,
        url: 'https://www.deq.virginia.gov/permits/water/wetlands-streams-vwp',
        lat: f.geometry?.coordinates?.[1],
        lon: f.geometry?.coordinates?.[0],
        county: clean(String(p.FIC_DESCRIPTION ?? '').replace(/\s+County$/i, '')),
        state: 'VA',
        facts: { site_name: clean(p.FAC_NAME), permit_no: `VWP ${p.PERMIT_NO}`, status: cls.toLowerCase(), filed_year: yr ? 2000 + +yr : null },
      }),
    );
  }
  return { signals };
}
