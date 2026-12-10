// Virginia construction stormwater permits for projects named as data centers. Filed before ground is
// broken, and the operator on the permit is very often the general contractor.
import { arcgisQuery } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';

const LAYER = 'https://gisdata.deq.virginia.gov/arcgis/rest/services/public/EDMA/MapServer/303';
// Contact name, e-mail and phone exist in this layer and are deliberately not requested.
const FIELDS = 'PERMIT_NUMBER,SWC_OPE_NAME,SWC_LOC_NAME,SWC_LOC_ADDRESS1,SWC_LOC_CITY,SWC_LOC_LAT,SWC_LOC_LNG,SWC_NATURE,SWC_DISTURB_ACRES,SWC_DEVEL_ACRES,SWC_EST_PROJ_START_DATE,SWC_EST_PROJ_END_DATE,SWC_APP_RECD_DT,SWC_APP_EFF_DT,SWC_APP_STATUS_CD,SWC_TERM_DATE';
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

export const meta = {
  id: 'va_deq_stormwater',
  name: 'Virginia construction stormwater permits (data centers)',
  publisher: 'Virginia Department of Environmental Quality',
  kind: "State regulator's map layer (GIS) of permit coverage.",
  url: 'https://www.deq.virginia.gov/permits/water/stormwater-construction',
  cadence: 'daily',
  geography: 'Virginia',
  what: 'Construction stormwater coverage for data center projects: project name, acres disturbed, planned start and end, and the operator on the permit (often the general contractor).',
  license: 'Virginia public agency data (DEQ GeoHub terms). Contact fields are not collected.',
  registry: ['va_deq_construction_stormwater'],
};

export async function run() {
  // project named as a data center, or the operator on the permit is a data center developer
  const NAME = ['%DATA CENTER%', '%DATACENTER%', '%DATA CAMPUS%', '%TECHNOLOGY CAMPUS%', '%TECH CAMPUS%', 'QTS %', 'VANTAGE %', '%CLOUDHQ%', '%CYRUSONE%', '%EQUINIX%', '%DIGITAL REALTY%'];
  const OPER = ['%DATA SERVICES%', '%DATA CENTER%', '%DATACENTER%', 'QTS %', 'VANTAGE DATA%', 'CLOUDHQ%', 'MICROSOFT CORP%', 'GOOGLE %', 'STACK INFRA%', 'ALIGNED DATA%', 'CYRUSONE%', 'EQUINIX%', 'DIGITAL REALTY%', 'COMPASS DATA%', 'IRON MOUNTAIN DATA%'];
  const where = [...NAME.map((p) => `UPPER(SWC_LOC_NAME) LIKE '${p}'`), ...OPER.map((p) => `UPPER(SWC_OPE_NAME) LIKE '${p}'`)].join(' OR ');
  const feats = await arcgisQuery(LAYER, { where, outFields: FIELDS, returnGeometry: 'false' }, { ttlHours: 20, timeoutMs: 90000 });
  const signals = [];
  for (const f of feats) {
    const a = f.attributes;
    const op = orgOnly(clean(a.SWC_OPE_NAME)); // organisations only: a private person's name is dropped
    const name = clean(a.SWC_LOC_NAME);
    const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);
    const acres = r2(num(a.SWC_DISTURB_ACRES));
    // Some permits carry directions in the city field ("Northwest of Louisa County Water & Sewer"); that is not a town.
    const cityRaw = clean(a.SWC_LOC_CITY);
    const city = cityRaw && !/\b(of|near|north|south|east|west|northwest|northeast|southwest|southeast|intersection|route|road)\b/i.test(cityRaw) ? titleCase(cityRaw) : null;
    signals.push(
      makeSignal('va_deq_stormwater', a.PERMIT_NUMBER, {
        type: 'stormwater',
        stage: a.SWC_TERM_DATE && a.SWC_APP_EFF_DT && a.SWC_TERM_DATE - a.SWC_APP_EFF_DT > 365 * 86400e3 ? 'S6' : null,
        date: day(a.SWC_APP_RECD_DT) ?? day(a.SWC_APP_EFF_DT),
        title: `${name}: construction stormwater permit ${a.PERMIT_NUMBER}${acres ? `, ${acres} acres disturbed` : ''}${op ? `, operator ${op}` : ''}`,
        url: 'https://www.deq.virginia.gov/permits/water/stormwater-construction',
        lat: a.SWC_LOC_LAT,
        lon: a.SWC_LOC_LNG,
        address: clean(a.SWC_LOC_ADDRESS1),
        city,
        state: 'VA',
        orgs: op ? [{ name: op, role: 'applicant' }] : [],
        facts: { site_name: name, permit_no: a.PERMIT_NUMBER, acres: r2(num(a.SWC_DEVEL_ACRES)) ?? acres, disturbed_acres: acres, work_start: day(a.SWC_EST_PROJ_START_DATE), work_end: day(a.SWC_EST_PROJ_END_DATE), status: a.SWC_TERM_DATE ? 'terminated (work finished)' : clean(a.SWC_APP_STATUS_CD) },
      }),
    );
  }
  return { signals };
}
