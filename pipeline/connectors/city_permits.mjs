// City and state building-permit feeds. Each city publishes permits through its own open-data API;
// this connector asks each one for permits that mention a data center and keeps the ones large enough
// to matter. Several feeds name the general contractor, the owner or the design firm.
import { getJson, arcgisQuery } from '../lib/http.mjs';
import { geocode, saveGeocodeCache } from '../lib/geo.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { permitSignal, socrata, org, isDC, material, dead } from '../lib/permits.mjs';

const SRC = 'city_permits';
const LIKE = (f) => `upper(${f}) like '%DATA CENTER%' OR upper(${f}) like '%DATACENTER%'`;
const CHI_ROLE = [
  [/^owner/i, 'owner'],
  [/architect/i, 'architect'],
  [/engineer/i, 'engineer'],
  [/general contractor/i, 'contractor'],
  [/contractor|masonry|plumb|electric|ventilation|refrigeration/i, 'subcontractor'],
];

const FEEDS = {
  'Austin, TX': async () => {
    const rows = await socrata('https://data.austintexas.gov/resource/3syk-w9eu.json', `(${LIKE('description')}) AND issue_date > '2022-01-01'`);
    return rows
      .filter((r) => /^BP|building/i.test(`${r.permittype} ${r.permit_type_desc}`) && material(r.total_job_valuation, r.total_new_add_sqft, r.description))
      .map((r) =>
        permitSignal(SRC, {
          id: r.permit_number, desc: r.description, applied: r.applieddate, issued: r.issue_date, final: /final/i.test(r.status_current ?? ''),
          value: r.total_job_valuation, sqft: r.total_new_add_sqft, status: r.status_current, url: r.link?.url ?? 'https://data.austintexas.gov/d/3syk-w9eu',
          lat: r.latitude, lon: r.longitude, address: titleCase(r.original_address1 ?? ''), city: 'Austin', state: 'TX',
          orgs: [...org(r.contractor_company_name, 'contractor'), ...org(r.applicant_org, 'applicant')],
        }),
      );
  },
  'Mesa, AZ': async () => {
    const rows = await socrata('https://citydata.mesaaz.gov/resource/dzpk-hxfb.json', `(${LIKE('description_of_work')} OR ${LIKE('application_name')}) AND opened_date > '2022-01-01'`);
    return rows
      .filter((r) => material(r.total_valuation, r.total_square_feet, r.description_of_work))
      .map((r) =>
        permitSignal(SRC, {
          id: r.permit_number, name: r.application_name, desc: r.description_of_work, applied: r.opened_date, issued: r.issued_date, final: /final|closed|complete/i.test(r.status ?? ''),
          value: r.total_valuation, sqft: r.total_square_feet, status: r.status, url: 'https://citydata.mesaaz.gov/d/dzpk-hxfb',
          lat: r.latitude, lon: r.longitude, address: titleCase(r.property_address ?? ''), city: 'Mesa', state: 'AZ',
          orgs: [...org(r.contractor_name, 'contractor'), ...org(r.applicant, 'applicant')],
          facts: { parcel: clean(r.parcel_number) },
        }),
      );
  },
  'Fort Worth, TX': async () => {
    const feats = await arcgisQuery(
      'https://services5.arcgis.com/3ddLCBXe1bRt7mzj/arcgis/rest/services/CFW_Open_Data_Development_Permits_View/FeatureServer/0',
      { where: "(UPPER(B1_WORK_DESC) LIKE '%DATA CENTER%' OR UPPER(B1_SPECIAL_TEXT) LIKE '%DATA CENTER%') AND File_Date >= DATE '2022-01-01'" },
      { ttlHours: 20, timeoutMs: 90000 },
    );
    return feats
      .filter((f) => /building/i.test(f.attributes.Permit_Type ?? '') && material(f.attributes.JobValue, f.attributes.SqFt, f.attributes.B1_WORK_DESC))
      .map((f) => {
        const a = f.attributes;
        const issuedLike = /issued|finaled|complete|inspection/i.test(a.Current_Status ?? '');
        return permitSignal(SRC, {
          id: a.Permit_No, name: a.B1_SPECIAL_TEXT, desc: a.B1_WORK_DESC, applied: a.File_Date, issued: issuedLike ? a.Status_Date : null, final: /finaled|complete/i.test(a.Current_Status ?? ''),
          value: a.JobValue, sqft: a.SqFt, status: a.Current_Status, url: 'https://data.fortworthtexas.gov/datasets/CFW::development-permits',
          lat: f.geometry?.y, lon: f.geometry?.x,
          address: [a.Addr_No, a.Direction, a.Street_Name, a.Street_Suffix].filter(Boolean).join(' ') || null, city: 'Fort Worth', state: 'TX',
          orgs: org(a.Owner_Full_Name, 'owner'),
        });
      });
  },
  'Chicago, IL': async () => {
    const rows = await socrata('https://data.cityofchicago.org/resource/ydr8-5enu.json', `(${LIKE('work_description')}) AND application_start_date > '2022-01-01'`);
    return rows
      .filter((r) => material(r.reported_cost, null, r.work_description))
      .map((r) => {
        const orgs = [];
        for (let i = 1; i <= 15; i++) {
          const role = CHI_ROLE.find(([re]) => re.test(r[`contact_${i}_type`] ?? ''))?.[1];
          if (role) orgs.push(...org(r[`contact_${i}_name`], role));
        }
        return permitSignal(SRC, {
          id: r.permit_, desc: r.work_description, applied: r.application_start_date, issued: r.issue_date, final: /complete|closed/i.test(r.permit_status ?? ''),
          value: r.reported_cost, status: r.permit_milestone ?? r.permit_status, url: `https://data.cityofchicago.org/resource/ydr8-5enu.json?permit_=${r.permit_}`,
          lat: r.latitude, lon: r.longitude, address: [r.street_number, r.street_direction, titleCase(r.street_name ?? '')].filter(Boolean).join(' '), city: 'Chicago', state: 'IL', orgs,
        });
      });
  },
  'San Jose, CA': async () => {
    const j = await getJson('https://data.sanjoseca.gov/api/3/action/datastore_search?resource_id=761b7ae8-3be1-4ad6-923d-c7af6404a904&q=%22data%20center%22&limit=500', { ttlHours: 20, timeoutMs: 60000 });
    const out = [];
    for (const r of j?.result?.records ?? []) {
      if (!isDC(r.FOLDERNAME, r.SUBTYPEDESCRIPTION) || !material(r.PERMITVALUATION, r.SQUAREFOOTAGE, r.WORKDESCRIPTION)) continue;
      const street = clean(String(r.gx_location ?? '').split(',')[0]);
      const hit = street ? await geocode(`${street}, San Jose, CA`, 'CA') : null;
      out.push(
        permitSignal(SRC, {
          id: r.FOLDERNUMBER, name: titleCase(r.FOLDERNAME ?? ''), desc: `${r.WORKDESCRIPTION ?? ''} (${r.SUBTYPEDESCRIPTION ?? ''})`, issued: r.ISSUEDATE, final: !!r.FINALDATE,
          value: r.PERMITVALUATION, sqft: r.SQUAREFOOTAGE, status: r.Status, url: 'https://data.sanjoseca.gov/dataset/active-building-permits',
          lat: hit?.lat, lon: hit?.lon, loc: hit ? 'address' : null, address: titleCase(street ?? ''), city: 'San Jose', county: 'Santa Clara', state: 'CA',
          orgs: [...org(r.OWNERNAME, 'owner'), ...org(r.CONTRACTOR, 'contractor')],
          facts: { parcel: clean(r.ASSESSORS_PARCEL_NUMBER) },
        }),
      );
    }
    return out;
  },
  'Los Angeles, CA': async () => {
    const rows = await socrata('https://data.lacity.org/resource/pi9x-tg5x.json', `(${LIKE('work_desc')}) AND submitted_date > '2022-01-01'`);
    return rows
      .filter((r) => material(r.valuation, null, r.work_desc))
      .map((r) =>
        permitSignal(SRC, {
          id: r.permit_nbr, desc: r.work_desc, applied: r.submitted_date, issued: r.issue_date, final: /final|cofo|completed/i.test(r.status_desc ?? ''),
          value: r.valuation, status: r.status_desc, url: `https://data.lacity.org/resource/pi9x-tg5x.json?permit_nbr=${r.permit_nbr}`,
          lat: r.lat, lon: r.lon, address: titleCase(r.primary_address ?? ''), city: 'Los Angeles', state: 'CA',
        }),
      );
  },
  'Nashville, TN': async () => {
    const feats = await arcgisQuery(
      'https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Building_Permit_Applications_Feature_Layer_view/FeatureServer/0',
      { where: "UPPER(Purpose) LIKE '%DATA CENTER%' OR UPPER(Purpose) LIKE '%DATACENTER%'", returnGeometry: 'false' },
      { ttlHours: 20, timeoutMs: 60000 },
    );
    return feats
      .filter((f) => material(f.attributes.Const_Cost, num(/([\d,]{5,})\s?SF/i.exec(f.attributes.Purpose ?? '')?.[1]?.replace(/,/g, '')), f.attributes.Purpose) || /new/i.test(f.attributes.Permit_Type_Description ?? ''))
      .map((f) => {
        const a = f.attributes;
        return permitSignal(SRC, {
          id: a.Permit__, desc: a.Purpose, applied: a.Date_Entered, issued: a.Date_Issued, value: a.Const_Cost,
          sqft: num(/([\d,]{5,})\s?SF/i.exec(a.Purpose ?? '')?.[1]?.replace(/,/g, '')), status: a.Permit_Type_Description,
          url: 'https://data.nashville.gov/datasets/building-permit-applications', lat: a.Lat, lon: a.Lon, address: titleCase(a.Address ?? ''), city: 'Nashville', state: 'TN',
          orgs: org(a.Contact, 'applicant'),
        });
      });
  },
  'Maryland (13 jurisdictions)': async () => {
    const rows = await socrata('https://opendata.maryland.gov/resource/bjy7-trsw.json', `(upper(desc_work) like '%DATA CENT%' OR upper(desc_work) like '%DATACENT%') AND permit_issue_date > '2022-01-01'`);
    const out = [];
    for (const r of rows) {
      if (!material(r.job_cost_amt, r.total_sqft, r.desc_work)) continue;
      const street = clean(r.site_address);
      const place = clean(r.full_jurisdiction);
      const hit = street && place ? await geocode(`${street}, ${place}, MD`, 'MD') : null;
      out.push(
        permitSignal(SRC, {
          id: `${place ?? r.county ?? ''} ${r.permit_no}`.trim(), desc: titleCase(clean(r.desc_work) ?? ''), issued: r.permit_issue_date, final: !!r.use_occupancy_date, value: r.job_cost_amt, sqft: r.total_sqft, status: r.permit_status,
          url: `https://opendata.maryland.gov/resource/bjy7-trsw.json?permit_no=${encodeURIComponent(r.permit_no)}`,
          lat: hit?.lat, lon: hit?.lon, loc: hit ? 'address' : null, address: street ? titleCase(street) : null, city: hit ? null : place, state: 'MD',
        }),
      );
    }
    return out;
  },
};

export const meta = {
  id: 'city_permits',
  name: 'City and state building permits',
  publisher: 'Open-data portals of Austin, Mesa, Fort Worth, Chicago, San Jose, Los Angeles, Nashville and Maryland',
  kind: 'Eight city and state open-data portals, each queried through its public API.',
  url: 'https://data.austintexas.gov/d/3syk-w9eu',
  cadence: 'daily',
  geography: 'TX, AZ, IL, CA, TN, MD (eight feeds)',
  what: 'Building permits that mention a data center and are worth at least one million dollars or 20,000 sq ft: applied and issued dates, declared value, and the contractor, owner or design firm where the city publishes it.',
  license: 'Each city or state open-data portal under its own open terms. Organisation names only; individual applicants are dropped.',
  registry: ['austin_issued_construction_permits', 'mesa_building_permits', 'fort_worth_development_permits', 'chicago_building_permits', 'ca_sanjose_active_building_permits', 'ca_la_building_permits', 'tn_nashville_building_permit_applications', 'md_statewide_building_permits'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [city, fn] of Object.entries(FEEDS)) {
    try {
      const got = (await fn()).filter((x) => !dead(x.facts.status));
      counts[city] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${city} (${String(e.message).slice(0, 50)})`);
    }
  }
  await saveGeocodeCache();
  log(`${JSON.stringify(counts)}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no feed answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Feeds that did not answer: ${failed.join('; ')}` : null };
}
