// Virginia county planning feeds. Northern Virginia counties publish their rezoning cases and their
// own data-center build-out layers as open map services. A rezoning or special-use case is usually
// the first official record of a campus, one to three years before construction.
import { getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { org, isDC, day, dead } from '../lib/permits.mjs';

const SRC = 'va_local';

/** Rough centre of a GeoJSON geometry (mean of the outer-ring vertices; fine at campus scale). */
function centre(g) {
  if (!g) return [null, null];
  if (g.type === 'Point') return g.coordinates;
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
  if (!ring?.length) return [null, null];
  return [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];
}
const gj = (url) => getJson(url, { ttlHours: 20, timeoutMs: 90000, retries: 1 });
const q = (layer, where, fields = '*') => `${layer}/query?where=${encodeURIComponent(where)}&outFields=${encodeURIComponent(fields)}&outSR=4326&f=geojson`;

const FEEDS = {
  'Prince William data center campuses': async () => {
    const j = await gj(q('https://gisweb.pwcva.gov/arcgis/rest/services/Planning/Build_Out_Analysis/MapServer/10', '1=1'));
    return (j.features ?? []).map((f) => {
      const p = f.properties;
      const [lon, lat] = centre(f.geometry);
      const status = clean(p.ProjectStatus) ?? '';
      const name = clean(p.CampusName) ?? clean(p.CaseName);
      const gfa = num(p.PlannedGFA);
      return makeSignal(SRC, `pwc-campus|${p.CaseNumber}|${name}`, {
        type: 'rezoning',
        stage: /complete/i.test(status) ? 'S6' : null,
        date: null,
        title: `${name}: Prince William County data center campus, case ${clean(p.CaseNumber) ?? 'not stated'} (${status.toLowerCase() || 'status not stated'})${gfa ? `, ${Math.round(gfa).toLocaleString('en-US')} sq ft planned` : ''}`,
        url: 'https://www.pwcva.gov/department/planning-office/data-center-opportunity-zone-overlay-district',
        lat,
        lon,
        county: 'Prince William',
        state: 'VA',
        // the county's case name is a project title, not a company: keep it only when it opens with a company's legal form
        orgs: /\b(llc|inc|corp|lp|ltd)\b/i.test(p.CaseName ?? '') ? org(clean(p.CaseName), 'developer') : [],
        facts: { site_name: name, zoning_case: clean(p.CaseNumber), status, sqft: gfa >= 20_000 ? gfa : null, remaining_sqft: num(p.RemainingGFA), in_overlay: clean(p.DCOOD) },
      });
    });
  },
  'Prince William pending planning cases': async () => {
    const j = await gj(q('https://gisweb.pwcva.gov/arcgis/rest/services/Planning/Land_Development/MapServer/4', '1=1'));
    return (j.features ?? [])
      .filter((f) => isDC(f.properties.PlanningCaseName) || /data|tech(nology)? park|digital gateway/i.test(f.properties.PlanningCaseName ?? ''))
      .map((f) => {
        const p = f.properties;
        const [lon, lat] = centre(f.geometry);
        return makeSignal(SRC, `pwc-case|${p.PlanningCaseNumber}`, {
          type: 'rezoning',
          date: null,
          title: `${clean(p.PlanningCaseName)}: pending Prince William County planning case ${p.PlanningCaseNumber} (${clean(p.PlanningCaseType) ?? 'case'})`,
          url: clean(p.StaffReportLink) ?? 'https://www.pwcva.gov/department/planning-office',
          lat,
          lon,
          county: 'Prince William',
          state: 'VA',
          facts: { site_name: clean(p.PlanningCaseName), zoning_case: clean(p.PlanningCaseNumber), status: 'pending' },
        });
      });
  },
  'Fairfax zoning applications': async () => {
    const j = await gj(`https://services1.arcgis.com/ioennV6PpG5Xodq0/arcgis/rest/services/PLUS_Zoning_Applications/FeatureServer/0/query?where=${encodeURIComponent("UPPER(WORK_DESCRIPTION) LIKE '%DATA CENTER%'")}&outFields=*&outSR=4326&f=geojson`);
    return (j.features ?? []).map((f) => {
      const p = f.properties;
      const [lon, lat] = centre(f.geometry);
      const sqft = num(/([\d,]{6,})\s*(?:sq|square|sf)/i.exec(p.WORK_DESCRIPTION ?? '')?.[1]?.replace(/,/g, ''));
      return makeSignal(SRC, `ffx|${p.RECORDID}`, {
        type: 'rezoning',
        date: day(p.SUBMITTED_DATE),
        title: `${orgOnly(clean(p.APPLICANT)) ?? 'Data center'}: Fairfax County zoning application ${p.RECORDID} (${clean(p.RECORD_STATUS)?.toLowerCase() ?? 'status not stated'})`,
        url: clean(p.LINK_URL) ?? 'https://plus.fairfaxcounty.gov/CitizenAccess/',
        lat,
        lon,
        county: 'Fairfax',
        state: 'VA',
        orgs: org(p.APPLICANT, 'applicant'),
        method: 'extracted',
        facts: { zoning_case: clean(p.RECORDID), status: clean(p.RECORD_STATUS), sqft: sqft >= 20_000 ? sqft : null, quote: clean(p.WORK_DESCRIPTION)?.slice(0, 320) },
      });
    });
  },
  'Stafford data center parcels': async () => {
    const j = await gj(q('https://services1.arcgis.com/qKiA6JuCrE2l72iL/arcgis/rest/services/Data_Center_Parcels_view_V2/FeatureServer/0', '1=1', 'NAME,STATUS,DESC_,ACREAGE,OwnerName1,ZonCode,PARCEL_ID_'));
    const byProject = new Map();
    for (const f of j.features ?? []) {
      const name = clean(f.properties.NAME);
      if (!name) continue;
      if (!byProject.has(name)) byProject.set(name, []);
      byProject.get(name).push(f);
    }
    return [...byProject.entries()].map(([name, feats]) => {
      const pts = feats.map((f) => centre(f.geometry)).filter((c) => c[0] !== null);
      const status = clean(feats[0].properties.STATUS) ?? '';
      // some projects repeat the campus total on every parcel, others give each parcel's own acreage
      const each = feats.map((f) => num(f.properties.ACREAGE) ?? 0);
      const acres = new Set(each).size === 1 ? each[0] : each.reduce((a, b) => a + b, 0);
      const tally = new Map();
      for (const f of feats) {
        const o = clean(f.properties.OwnerName1);
        if (o && !/^vepco$|virginia electric|dominion/i.test(o)) tally.set(o, (tally.get(o) ?? 0) + 1);
      }
      const owners = [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([o]) => o);
      const sqft = num(String(feats.map((f) => f.properties.DESC_).find(Boolean) ?? '').replace(/[^0-9.]/g, ''));
      return makeSignal(SRC, `stafford|${name}`, {
        type: 'rezoning',
        stage: /construction/i.test(status) ? 'S5' : /approved/i.test(status) ? 'S3' : null,
        date: null,
        title: `${name}: Stafford County data center project (${status.toLowerCase() || 'status not stated'}), ${feats.length} parcel${feats.length === 1 ? '' : 's'}, ${Math.round(acres)} acres`,
        url: 'https://staffordcountyva.gov/government/departments_p-z/planning_and_zoning/data_centers.php',
        lat: pts.length ? pts.reduce((a, c) => a + c[1], 0) / pts.length : null,
        lon: pts.length ? pts.reduce((a, c) => a + c[0], 0) / pts.length : null,
        county: 'Stafford',
        state: 'VA',
        orgs: owners.slice(0, 2).flatMap((o) => org(titleCase(o), 'owner')),
        facts: { site_name: name, status, acres: Math.round(acres) || null, sqft: sqft >= 20_000 ? sqft : null, parcels: feats.length },
      });
    });
  },
  'Chesterfield zoning cases': async () => {
    const j = await gj(q('https://services3.arcgis.com/TsynfzBSE6sXfoLq/arcgis/rest/services/Planning_ProdA/FeatureServer/21', "UPPER(CaseName) LIKE '%DATA CENTER%' OR UPPER(CaseDescription) LIKE '%DATA CENTER%'"));
    return (j.features ?? []).map((f) => {
      const p = f.properties;
      const [lon, lat] = centre(f.geometry);
      return makeSignal(SRC, `chesterfield|${p.CaseNum}`, {
        type: 'rezoning',
        date: day(p.FinalDate),
        title: `${clean(p.CaseName)}: Chesterfield County zoning case ${p.CaseNum} (${clean(p.Status)?.toLowerCase() ?? 'status not stated'})`,
        url: 'https://www.chesterfield.gov/1056/Planning',
        lat,
        lon,
        county: 'Chesterfield',
        state: 'VA',
        method: 'extracted',
        facts: { site_name: clean(p.CaseName), zoning_case: clean(p.CaseNum), status: clean(p.Status), acres: num(p.Acres), quote: clean(p.CaseDescription)?.slice(0, 320) },
      });
    });
  },
  'Loudoun legislative applications': async () => {
    const j = await gj(q('https://logis.loudoun.gov/gis/rest/services/COL/PlanningZoning/MapServer/3', "UPPER(LA_APPLICATION_NAME) LIKE '%DATA%' OR UPPER(LA_DESCRIPTION) LIKE '%DATA CENTER%'"));
    return (j.features ?? [])
      .filter((f) => isDC(f.properties.LA_APPLICATION_NAME, f.properties.LA_DESCRIPTION))
      .map((f) => {
        const p = f.properties;
        const [lon, lat] = centre(f.geometry);
        return makeSignal(SRC, `loudoun-la|${p.LA_APPLICATION_NUMBER}`, {
          type: 'rezoning',
          date: day(p.LA_APPROVAL_DATE),
          title: `${titleCase(clean(p.LA_APPLICATION_NAME) ?? '')}: Loudoun County application ${p.LA_APPLICATION_NUMBER} (${clean(p.LA_TYPE) ?? 'legislative'}${p.LA_APPROVAL_DATE ? ', approved' : ', in review'})`,
          url: 'https://www.loudoun.gov/3362/LOLA',
          lat,
          lon,
          county: 'Loudoun',
          state: 'VA',
          method: 'extracted',
          facts: { site_name: titleCase(clean(p.LA_APPLICATION_NAME) ?? ''), zoning_case: clean(p.LA_APPLICATION_NUMBER), status: p.LA_APPROVAL_DATE ? 'approved' : 'in review', quote: clean(p.LA_DESCRIPTION)?.slice(0, 320) },
        });
      });
  },
};

export const meta = {
  id: 'va_local',
  name: 'Virginia county planning cases',
  publisher: 'Prince William, Fairfax, Stafford, Chesterfield and Loudoun county GIS',
  kind: 'Five county government map layers (GIS) of planning cases.',
  url: 'https://gisweb.pwcva.gov/arcgis/rest/services/Planning',
  cadence: 'daily',
  geography: 'Northern and central Virginia',
  what: 'Rezoning and special-use cases for data center campuses, plus the counties\' own data center build-out layers: case number, status, planned square footage, acreage and the applicant or owner.',
  license: 'County public records served from open map services (no licence statement on the services).',
  registry: ['pwc_data_center_campuses', 'pwc_planning_pending_cases', 'fairfax_plus_zoning_applications', 'stafford_data_center_projects', 'chesterfield_zoning_cases', 'loudoun_legislative_applications'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [name, fn] of Object.entries(FEEDS)) {
    try {
      const got = (await fn()).filter((x) => !dead(x.facts.status)); // withdrawn and denied cases are not pipeline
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
