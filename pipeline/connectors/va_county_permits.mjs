// Northern Virginia building permits. Loudoun County publishes every permit in its LandMARC system as
// an open table, plus a staff-checked list of data center building permits; Prince William County
// publishes one point per data center building with its permit case and status. Together they show
// which buildings on a campus have actually been permitted, are under construction or are finished.
import { getJson, arcgisQuery } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { permitSignal, isDC, usd, day, dead } from '../lib/permits.mjs';

const SRC = 'va_county_permits';
const opt = { ttlHours: 20, timeoutMs: 90000, retries: 1 };
const big = (value, sqft) => (usd(value) ?? 0) >= 1_000_000 || (num(sqft) ?? 0) >= 20_000;

const LANDMARC = 'https://logis.loudoun.gov/gis/rest/services/LMARC/LandMARC_Permits/MapServer';
const LM_FIELDS = 'PermitNumber,PermitType,PermitStatus,PermitWorkClass,APPLYDATE,ISSUEDATE,FINALIZEDATE,ParcelPIN,ADDRESSLINE1,ADDRESSLINE2,STREETTYPE,CITY,DESCRIPTION,SQUAREFEET,VALUE';
const LM_WHERE = "PermitType = 'Building (Commercial)' AND UPPER(DESCRIPTION) LIKE '%DATA CENTER%' AND (VALUE >= 1000000 OR SQUAREFEET >= 20000)";
const DASH = 'https://services1.arcgis.com/MxjRokvPm7bjslyR/arcgis/rest/services/DC_Permits_3-1-2026/FeatureServer/0';
const PARCELS = 'https://services1.arcgis.com/MxjRokvPm7bjslyR/arcgis/rest/services/Stacked_Parcels_Owner/FeatureServer/0';
const PWC = 'https://gisweb.pwcva.gov/arcgis/rest/services/Planning/Build_Out_Analysis/MapServer/9';

const pin12 = (v) => (v === null || v === undefined || v === '' ? null : String(v).replace(/\D/g, '').padStart(12, '0'));

/** Parcel centre and owner for a list of Loudoun parcel numbers (the permit tables carry no coordinates). */
async function loudounParcels(pins) {
  const out = new Map();
  const list = [...new Set(pins.filter(Boolean))];
  for (let i = 0; i < list.length; i += 60) {
    const where = `PA_MCPI IN (${list.slice(i, i + 60).map((p) => `'${p}'`).join(',')})`;
    const j = await getJson(`${PARCELS}/query?where=${encodeURIComponent(where)}&outFields=PA_MCPI,OWNER&returnGeometry=false&returnCentroid=true&outSR=4326&f=json`, opt);
    for (const f of j.features ?? []) {
      if (!out.has(f.attributes.PA_MCPI)) out.set(f.attributes.PA_MCPI, { lat: f.centroid?.y, lon: f.centroid?.x, owner: orgOnly(clean(f.attributes.OWNER)) });
    }
  }
  return out;
}

async function loudoun() {
  const issued = await arcgisQuery(`${LANDMARC}/1`, { where: LM_WHERE, outFields: LM_FIELDS, returnGeometry: 'false' }, opt);
  const submitted = await arcgisQuery(`${LANDMARC}/2`, { where: LM_WHERE, outFields: LM_FIELDS, returnGeometry: 'false' }, opt);
  const dash = (await getJson(`${DASH}/query?where=1%3D1&outFields=*&f=json`, opt)).features ?? [];
  const live = [...issued, ...submitted].map((f) => f.attributes);
  const have = new Set(live.map((a) => a.PermitNumber));
  // the staff list adds permits whose description never says "data center"; ones issued before 2018 are left out as history
  const extra = dash.map((f) => f.attributes).filter((a) => a.Permit_Number && !have.has(a.Permit_Number) && String(a.Permit_Issue_Date ?? a.Permit_Apply_Date ?? '') >= '2018-01-01' && big(a.Estimated_Construction_Cost, a.Permit_Square_Feet) && /building|new construction|addition/i.test(a.Permit_Type ?? ''));
  const parcels = await loudounParcels([...live.map((a) => pin12(a.ParcelPIN)), ...extra.map((a) => pin12(a.Current_Base_Parcel_PIN ?? a.Permit_Base_Parcel))]);
  const out = [];
  const add = (p, pin) => {
    const lot = parcels.get(pin);
    out.push(
      permitSignal(SRC, {
        ...p, lat: lot?.lat, lon: lot?.lon, loc: lot?.lat ? 'address' : null, county: 'Loudoun', state: 'VA',
        orgs: lot?.owner ? [{ name: titleCase(lot.owner), role: 'owner' }] : [],
        facts: { parcel: pin, ...(p.facts ?? {}) },
      }),
    );
  };
  for (const a of live) {
    const street = clean([a.ADDRESSLINE1, a.ADDRESSLINE2, a.STREETTYPE].filter((x) => x && String(x).trim()).join(' '));
    add(
      {
        id: a.PermitNumber, desc: clean(String(a.DESCRIPTION ?? '').replace(/\.?\s*electronic copy\.?/gi, '')), applied: a.APPLYDATE, issued: a.ISSUEDATE, final: !!a.FINALIZEDATE,
        value: a.VALUE, sqft: a.SQUAREFEET, status: `${clean(a.PermitWorkClass) ?? 'building'}, ${clean(a.PermitStatus)?.toLowerCase() ?? 'status not stated'}`,
        url: `${LANDMARC}/${a.ISSUEDATE ? 1 : 2}/query?where=${encodeURIComponent(`PermitNumber='${a.PermitNumber}'`)}&outFields=${LM_FIELDS}&f=html`,
        address: street ? titleCase(street) : null, city: a.CITY ? titleCase(clean(a.CITY)) : null,
      },
      pin12(a.ParcelPIN),
    );
  }
  for (const a of extra) {
    const date = (v) => (v && !/^1899/.test(v) ? v : null);
    // "22175 BEAUMEADE CIR ASHBURN VA 20147": split the street from the town; some rows carry the town only
    const full = clean(a.Address) ?? '';
    const town = /\b(ASHBURN|STERLING|LEESBURG|ALDIE|CHANTILLY|DULLES|ARCOLA|HERNDON|SOUTH RIDING|BRAMBLETON)\b,?\s+VA\b/i.exec(full);
    const street = town && /^\d/.test(full) ? clean(full.slice(0, town.index).replace(/\s+UNIT\s+\S+$/i, '')) : null;
    const towns = town;
    add(
      {
        id: a.Permit_Number, desc: clean(String(a.Permit_Description ?? '').replace(/\*+\s*FAST TRACK\s*\*+/i, '').replace(/\.?\s*electronic copy\.?/gi, '')) ?? 'Data center building', applied: date(a.Permit_Apply_Date), issued: date(a.Permit_Issue_Date), final: !!date(a.Permit_Finaled_Date),
        value: a.Estimated_Construction_Cost, sqft: a.Permit_Square_Feet, status: `${clean(a.Permit_Type) ?? 'building'}, ${clean(a.Permit_Status)?.toLowerCase() ?? 'status not stated'}`,
        url: `${DASH}/query?where=${encodeURIComponent(`Permit_Number='${a.Permit_Number}'`)}&outFields=*&f=html`,
        address: street ? titleCase(street) : null, city: towns ? titleCase(towns[1]) : null,
        facts: { county_list: 'on the county staff list of data center building permits (occupancy code 91: data center)', scale: clean(a.Data_Center_Scale) },
      },
      pin12(a.Current_Base_Parcel_PIN ?? a.Permit_Base_Parcel),
    );
  }
  return out;
}

async function princeWilliam() {
  const j = await getJson(`${PWC}/query?where=1%3D1&outFields=GlobalID,GPIN,BuildingName,Address,BuildingID,BuildingStatus,YearBuilt,PermitCase,PermitStatus,GFA,OCCDate,PlanningCaseNumber,PlanningCaseName&outSR=4326&f=json`, opt);
  if (j.error) throw new Error(`ArcGIS error: ${JSON.stringify(j.error).slice(0, 120)}`);
  return (j.features ?? []).map((f) => {
    const a = f.attributes;
    const status = clean(a.BuildingStatus) ?? '';
    const permit = a.PermitCase && !/null/i.test(a.PermitCase) ? clean(a.PermitCase) : null;
    const gfa = num(a.GFA);
    const done = /completed/i.test(status);
    const building = /under construction/i.test(status);
    const name = clean(a.BuildingName) ?? 'Data center building';
    const size = gfa >= 1000 ? `, ${Math.round(gfa).toLocaleString('en-US')} sq ft` : '';
    return makeSignal(SRC, `pwc-building|${a.GlobalID}`, {
      // a planned or pending building has no permit yet: it is recorded as a site-plan stage record, not as construction
      type: done || building ? 'building_permit' : 'site_plan',
      stage: done ? 'S6' : building ? null : 'S2',
      date: done ? day(a.OCCDate) : null,
      title: done
        ? `${name}: Prince William County lists this data center building as completed${permit ? ` (permit ${permit})` : ''}${size}`
        : building
          ? `${name}: Prince William County lists this data center building as under construction${permit ? `, permit ${permit} issued` : ''}${size}`
          : `${name}: Prince William County lists this data center building as ${status.toLowerCase() || 'planned'}, no building permit yet${size}`,
      url: 'https://gisweb.pwcva.gov/arcgis/rest/services/Planning/Build_Out_Analysis/MapServer/9',
      lat: f.geometry?.y,
      lon: f.geometry?.x,
      address: a.Address ? titleCase(clean(a.Address)) : null,
      county: 'Prince William',
      state: 'VA',
      facts: { site_name: name, permit_no: permit, status: status.toLowerCase() || null, sqft: gfa >= 20_000 ? gfa : null, parcel: clean(a.GPIN), zoning_case: clean(a.PlanningCaseNumber), zoning_case_name: /\s&|,\s/.test(a.PlanningCaseName ?? '') ? orgOnly(clean(a.PlanningCaseName)) : clean(a.PlanningCaseName), year_built: done ? num(a.YearBuilt) : null },
    });
  });
}

const FEEDS = { 'Loudoun building permits': loudoun, 'Prince William data center buildings': princeWilliam };

export const meta = {
  id: SRC,
  name: 'Loudoun and Prince William building permits',
  publisher: 'Loudoun County and Prince William County, Virginia',
  kind: 'Two county government permit tables and map layers (GIS), queried through their public APIs.',
  url: 'https://logis.loudoun.gov/gis/rest/services/LMARC/LandMARC_Permits/MapServer',
  cadence: 'daily',
  geography: 'Loudoun County and Prince William County, Virginia',
  what: 'Commercial building permits for data centers in Loudoun County worth at least one million dollars or 20,000 sq ft (applied, issued and final dates, value, floor area, parcel owner), and Prince William County\'s list of data center buildings with each building\'s permit case, floor area and status (planned, pending, under construction or completed).',
  license: 'County public records served from open map services (no licence statement on the services). Organisation names only: parcel owners that could be private people are dropped.',
  registry: ['loudoun_landmarc_permits_issued', 'loudoun_landmarc_permits_submitted', 'loudoun_data_center_dashboard_permits', 'loudoun_parcels_owner', 'pwc_data_center_buildings_sites'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [name, fn] of Object.entries(FEEDS)) {
    try {
      const got = (await fn()).filter((x) => !dead(x.facts.status));
      counts[name] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${name} (${String(e.message).slice(0, 50)})`);
    }
  }
  log(`${JSON.stringify(counts)}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no feed answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Feeds that did not answer: ${failed.join('; ')}` : null };
}
