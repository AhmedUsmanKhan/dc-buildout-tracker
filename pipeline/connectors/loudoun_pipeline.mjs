// Loudoun County, VA: the county's own GIS layer of data-center sites in its development pipeline.
// One polygon per site plan application, with the plan number, zoning case, status and building area.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';

const LAYER = 'https://services1.arcgis.com/MxjRokvPm7bjslyR/arcgis/rest/services/Pipeline_Data_Center_Areas/FeatureServer/1';

export const meta = {
  id: 'loudoun_pipeline',
  name: 'Loudoun County data center pipeline (county GIS)',
  publisher: 'Loudoun County, Virginia',
  kind: 'County government map layer (GIS), maintained by the planning department.',
  url: 'https://www.loudoun.gov/6191/Data-Centers',
  cadence: 'monthly',
  geography: 'Loudoun County, VA',
  what: 'Every data-center site plan the county is processing or has approved but is not yet built: plan number, zoning case, status, building square feet.',
  license: 'Public county GIS data; acknowledge Loudoun County.',
  registry: ['loudoun_pipeline_data_center_areas'],
};

function centroid(geom) {
  const rings = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();
  let sx = 0, sy = 0, n = 0;
  for (const [x, y] of rings[0] ?? []) {
    sx += x; sy += y; n++;
  }
  return n ? [sx / n, sy / n] : [null, null];
}

export async function run() {
  const gj = await getJson(`${LAYER}/query?where=1%3D1&outFields=*&outSR=4326&f=geojson`, { ttlHours: 24, timeoutMs: 60000 });
  const signals = [];
  for (const f of gj.features ?? []) {
    const p = f.properties ?? {};
    if (!f.geometry) continue;
    const [lon, lat] = centroid(f.geometry);
    const app = clean(p.Application);
    const status = clean(p.FIRST_Status) ?? '';
    const sub = clean(p.FIRST_Subdivision);
    signals.push(
      makeSignal('loudoun_pipeline', app ?? p.OBJECTID, {
        type: 'site_plan',
        date: null,
        title: `${sub ? titleCase(sub) : 'Data center site'}: site plan ${app ?? ''} ${status.toLowerCase().startsWith('approved') ? 'approved' : 'under county review'}`,
        url: 'https://www.loudoun.gov/6191/Data-Centers',
        lat,
        lon,
        county: 'Loudoun',
        state: 'VA',
        facts: {
          site_name: sub ? `${titleCase(sub)} (${app})` : app,
          permit_no: app,
          zoning_case: clean(p.FIRST_Zoning_Case_Num),
          status: status.toLowerCase(),
          sqft: num(p.FIRST_Overall_SQ_FT),
          acres: num(p.SUM_Pipeline_Acres),
        },
      }),
    );
  }
  return { signals };
}
