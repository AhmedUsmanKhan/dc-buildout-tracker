// Site plans and land-use applications from four local governments that publish their case files as
// open map layers: Fairfax, Chesterfield and Stafford counties in Virginia and the City of Round Rock
// in Texas. A site plan or grading plan is filed after the rezoning and before the building permit,
// so it marks the point where a data center campus moves from approval to engineering.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { isDC, day, dead } from '../lib/permits.mjs';

const SRC = 'local_land_cases';
const opt = { ttlHours: 20, timeoutMs: 90000, retries: 1 };

/** Rough centre of an ArcGIS JSON geometry (point, or mean of the first ring's vertices; fine at campus scale). */
function centre(g) {
  if (!g) return [null, null];
  if (Number.isFinite(g.x)) return [g.x, g.y];
  const ring = g.rings?.[0];
  if (!ring?.length) return [null, null];
  return [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
}
async function layer(url, where, fields = '*') {
  const j = await getJson(`${url}/query?where=${encodeURIComponent(where)}&outFields=${encodeURIComponent(fields)}&outSR=4326&f=json`, opt);
  if (j.error) throw new Error(`ArcGIS error: ${JSON.stringify(j.error).slice(0, 120)}`);
  return j.features ?? [];
}
// county staff add routing codes to project names: "(SU)", "[EPLAN/SU]", "(SF) (HM)"
const tidyName = (t) => titleCase(clean(String(t ?? '').replace(/[([][^)\]]{0,12}[)\]]/g, ' ')) ?? '').replace(/\bCtr\b/g, 'Center').replace(/\bMcl/g, 'McL').replace(/\bGwv\b/g, 'GWV');

const FEEDS = {
  'Fairfax site plans': async () => {
    const feats = await layer(
      'https://services1.arcgis.com/ioennV6PpG5Xodq0/arcgis/rest/services/Site_Records_PLUS/FeatureServer/0',
      "UPPER(PROJECT_NAME) LIKE '%DATA CENTER%' AND SUBMITTED_DATE >= DATE '2020-01-01'",
      'RECORDID,APPTYPEALIAS,PROJECT_NAME,PARCEL_ID,RECORD_STATUS,SUBMITTED_DATE,APPROVED_DATE,PROJECT_STATUS,MAR_ADDRESS,LINK_URL',
    );
    return feats
      // plans only: bonds, waivers, plats and soil reports filed under the same project are paperwork, not milestones
      .filter((f) => /^(site plan|minor site plan|rough grading plan|public improvement plan)/i.test(f.attributes.APPTYPEALIAS ?? ''))
      .map((f) => {
        const a = f.attributes;
        const [lon, lat] = centre(f.geometry);
        const name = tidyName(a.PROJECT_NAME);
        const kind = clean(a.APPTYPEALIAS)?.toLowerCase() ?? 'site plan';
        const approved = day(a.APPROVED_DATE);
        return makeSignal(SRC, `ffx-site|${a.RECORDID}`, {
          type: 'site_plan',
          date: day(a.SUBMITTED_DATE),
          title: `${name}: Fairfax County ${kind} ${a.RECORDID} submitted${approved ? `, approved ${approved}` : ''} (record status: ${clean(a.RECORD_STATUS)?.toLowerCase() ?? 'not stated'})`,
          url: clean(a.LINK_URL) ?? 'https://plus.fairfaxcounty.gov/CitizenAccess/',
          lat,
          lon,
          address: a.MAR_ADDRESS ? titleCase(clean(String(a.MAR_ADDRESS).split(',')[0])) : null,
          county: 'Fairfax',
          state: 'VA',
          facts: { site_name: name, permit_no: `Fairfax ${a.RECORDID}`, plan_type: kind, status: clean(a.RECORD_STATUS), approved, project_status: clean(a.PROJECT_STATUS), parcel: clean(a.PARCEL_ID) },
        });
      });
  },
  'Chesterfield site plans': async () => {
    const feats = await layer('https://services3.arcgis.com/TsynfzBSE6sXfoLq/arcgis/rest/services/Planning_ProdA/FeatureServer/16', "UPPER(CaseName) LIKE '%DATA CENTER%'", 'CaseNum,CaseName,Status,Acres,FinalDate,ProjectType');
    return feats.map((f) => {
      const a = f.attributes;
      const [lon, lat] = centre(f.geometry);
      const name = titleCase(clean(String(a.CaseName).replace(/\bPLASE\b/i, 'PHASE')) ?? '').replace(/\bCtp\b/g, 'CTP').replace(/\bSsp(\d)/g, 'SSP$1');
      const acres = num(a.Acres);
      return makeSignal(SRC, `chesterfield-site|${a.CaseNum}`, {
        type: 'site_plan',
        date: day(a.FinalDate), // the decision date; cases still in review carry no date in this layer
        title: `${name}: Chesterfield County site plan ${a.CaseNum} (${clean(a.Status)?.toLowerCase() ?? 'status not stated'})${acres ? `, ${acres} acres` : ''}`,
        url: 'https://www.chesterfield.gov/1056/Planning',
        lat,
        lon,
        county: 'Chesterfield',
        state: 'VA',
        facts: { site_name: name, permit_no: `Chesterfield ${a.CaseNum}`, status: clean(a.Status), acres },
      });
    });
  },
  'Stafford pending applications': async () => {
    const base = 'https://services1.arcgis.com/qKiA6JuCrE2l72iL/arcgis/rest/services/Pending_Developments_Applications_Map_WFL1/FeatureServer';
    const out = [];
    const seen = new Set();
    // three layers: comprehensive plan compliance review, conditional use permit, zoning reclassification
    for (const n of [0, 1, 2]) {
      const feats = await layer(`${base}/${n}`, "UPPER(PROJNAME) LIKE '%DATA C%'", 'APNO,PROJNAME,Project_description,MILESTONE,PARCEL_ID_NSP,WEB_LINK');
      for (const f of feats) {
        const a = f.attributes;
        if (!a.APNO || seen.has(a.APNO) || !isDC(String(a.PROJNAME).replace(/\bCTR\b/i, 'CENTER'))) continue;
        seen.add(a.APNO);
        const [lon, lat] = centre(f.geometry);
        const name = tidyName(a.PROJNAME);
        const kind = clean(a.Project_description) ?? 'Development application';
        out.push(
          makeSignal(SRC, `stafford-app|${a.APNO}`, {
            type: 'rezoning',
            date: null, // the layer carries no filing date
            title: `${name}: Stafford County ${kind.toLowerCase()} application ${a.APNO} (${clean(a.MILESTONE)?.toLowerCase() ?? 'pending'})`,
            url: clean(a.WEB_LINK) ?? 'https://staffordcountyva.gov/government/departments_p-z/planning_and_zoning/data_centers.php',
            lat,
            lon,
            county: 'Stafford',
            state: 'VA',
            facts: { site_name: name, zoning_case: clean(a.APNO), case_type: kind, status: clean(a.MILESTONE) },
          }),
        );
      }
    }
    return out;
  },
  'Round Rock development cases': async () => {
    const feats = await layer('https://services.arcgis.com/KaARkuoKF9vrGr3P/arcgis/rest/services/Large_Development_Projects/FeatureServer/0', '1=1', 'CASE_TYPE,PROJECT_NO,DATE_CREATED,PROJECT_NAME,STATUS,ADDRESS,DESCRIPTION');
    const STATUS = { APPRVDBYCC: 'approved by city council', PENDINGCC: 'pending at city council', REVIEW: 'in review', STAFFRVWPZ: 'in staff review for the planning and zoning commission' };
    return feats
      .filter((f) => isDC(f.attributes.DESCRIPTION, f.attributes.PROJECT_NAME))
      .map((f) => {
        const a = f.attributes;
        const [lon, lat] = centre(f.geometry);
        const acres = num(/([\d.]+)\s*acres/i.exec(a.DESCRIPTION ?? '')?.[1]);
        const status = STATUS[a.STATUS] ?? clean(a.STATUS)?.toLowerCase() ?? 'status not stated';
        const site = /site plan|sdp/i.test(a.CASE_TYPE ?? '');
        return makeSignal(SRC, `roundrock|${a.PROJECT_NO}`, {
          type: site ? 'site_plan' : 'rezoning',
          date: day(a.DATE_CREATED),
          title: `${clean(a.PROJECT_NAME)}: City of Round Rock ${clean(a.CASE_TYPE)?.toLowerCase() ?? 'development'} case ${a.PROJECT_NO} (${status})${acres ? `, ${acres} acres` : ''}`,
          url: `https://services.arcgis.com/KaARkuoKF9vrGr3P/arcgis/rest/services/Large_Development_Projects/FeatureServer/0/query?where=${encodeURIComponent(`PROJECT_NO='${a.PROJECT_NO}'`)}&outFields=*&f=html`,
          lat,
          lon,
          address: a.ADDRESS ? titleCase(clean(String(a.ADDRESS).split(',')[0])) : null,
          city: 'Round Rock',
          county: 'Williamson',
          state: 'TX',
          method: 'extracted',
          facts: { site_name: clean(a.PROJECT_NAME), zoning_case: clean(a.PROJECT_NO), case_type: clean(a.CASE_TYPE), status, acres, quote: clean(a.DESCRIPTION)?.slice(0, 320) },
        });
      });
  },
};

export const meta = {
  id: SRC,
  name: 'Local site plans and land-use cases',
  publisher: 'Fairfax, Chesterfield and Stafford counties (Virginia) and the City of Round Rock (Texas)',
  kind: 'Four local government map layers (GIS) of site plans and development applications.',
  url: 'https://services1.arcgis.com/ioennV6PpG5Xodq0/arcgis/rest/services/Site_Records_PLUS/FeatureServer',
  cadence: 'daily',
  geography: 'Fairfax, Chesterfield and Stafford counties, Virginia; Round Rock, Texas',
  what: 'Site plans, grading plans, rezoning and use-permit applications whose project name or description says data center: the case number, type, status, filing or decision date where the layer has one, and acreage.',
  license: 'Local government public records served from open map services (no licence statement on the services). No applicant or contact fields are requested.',
  registry: ['fairfax_plus_site_records', 'chesterfield_site_plan_cases', 'stafford_pending_development_applications', 'round_rock_large_development_projects'],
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
