// State environmental and permit registers that publish an open API. Each one is an early, official
// trace of a project: an environmental review notice, a pending air permit, or an incentive certificate.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, titleCase, isCrypto, DC_RE } from '../lib/util.mjs';
import { socrata, org, isDC, day, usd, shortUsd, dead } from '../lib/permits.mjs';
import { orgOnly } from '../lib/orgname.mjs';

const SRC = 'state_filings';
const gensets = (text) => {
  const m = /(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:main |emergency |diesel |backup |standby |new )*(?:generator|genset|engine)/i.exec(text ?? '');
  if (!m) return null;
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
  return num(m[1]) ?? words[m[1].toLowerCase()] ?? null;
};

// A notice can mention a data center without being about one: a fibre-optic line that will serve data centers, a
// warehouse, a laboratory with a server floor, a hydrogen plant on a site named after an old data center.
const OTHER_PROJECT = /\bfib(er|re)[\s-]?optics?\b|\b(submerged|submarine|underwater)\b.{0,20}\bcable\b|\bwarehouses?\b|\brecycling cent|\blaborator(y|ies)\b|\bhydrogen\b/i;
// Crypto mines call themselves data centers in these registers.
const MINER = /\bmining\b|\bbit\s?farms?\b|\bcryptocurrenc/i;

/**
 * Why a state filing is left out, or null to keep it. Pure.
 * @param {string} name  the proposal or facility name
 * @param {string} description  the filing's own description
 * @param {string} [applicant]
 */
export function notADataCenterFiling(name, description, applicant) {
  const n = clean(name) ?? '';
  const d = clean(description) ?? '';
  if (isCrypto(n, d) || MINER.test(`${n} ${applicant ?? ''}`) || MINER.test(d.slice(0, 200))) return 'crypto mine';
  if (OTHER_PROJECT.test(n)) return 'another kind of project';
  // The description's opening says what is being built. It overrides the name when it is short and names something
  // else ("New Green Hydrogen Facility"), and decides when the name does not say data center at all.
  const opening = d.slice(0, 200);
  if (OTHER_PROJECT.test(opening) && (!DC_RE.test(n) || !DC_RE.test(d))) return 'another kind of project';
  return null;
}

/** Filing descriptions sometimes name the person who signed the form. Only organisations are kept. */
export const noPeople = (text) =>
  clean(
    String(text ?? '')
      .replace(/\b(was |were )?(submitted|filed|prepared|requested)\s+by\s+(?:M[rs]s?\.?\s+)?[A-Z][a-z]+(?:\s+[A-Z]\.)?\s+[A-Z][a-zA-Z'-]+,?\s+(on behalf of)\b/g, '$1$2 $3')
      .replace(/\S+@\S+\.[a-z]{2,}/gi, '')
      .replace(/\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, ''),
  );

/** "75 THIRD AVE Orangeburg 10962" -> street and town. The town is what follows the last street word. */
const STREET_WORD = /^(st|street|ave|avenue|rd|road|dr|drive|blvd|boulevard|ln|lane|hwy|highway|way|pkwy|parkway|ct|court|pl|place|tpke|turnpike|ter|terrace|cir|circle|sq|plz|plaza|expy|route|rte)\.?$/i;
export function nyPlace(location, town) {
  const m = /^(.*\S)\s+(\d{5})(-\d{4})?$/.exec(clean(location) ?? '');
  if (!m) return { address: null, city: titleCase(clean(town) ?? '') || null };
  const words = m[1].split(' ');
  let cut = -1;
  for (let i = 0; i < words.length - 1; i++) if (STREET_WORD.test(words[i])) cut = i;
  if (cut < 0) return { address: null, city: titleCase(clean(town) ?? '') || null };
  return { address: titleCase(words.slice(0, cut + 1).join(' ')), city: titleCase(words.slice(cut + 1).join(' ')) };
}

const left = {};
const leave = (why) => {
  left[why] = (left[why] ?? 0) + 1;
  return false;
};

const FEEDS = {
  // Washington: every State Environmental Policy Act notice, statewide, daily.
  'Washington SEPA register': async () => {
    const rows = await getJson('https://data.wa.gov/resource/mmcb-z6jf.json?$q=%22data%20center%22&$order=leadagencyissuedate%20DESC&$limit=1000', { ttlHours: 20, timeoutMs: 60000 });
    return rows
      .filter((r) => r.proposaltypename !== 'Nonproject' && isDC(r.proposalname, r.proposaldescription) && !/remodel|wellbeing|school|hospital/i.test(r.proposalname ?? '') && String(r.leadagencyissuedate ?? r.publisheddate ?? '') >= '2021')
      .filter((r) => {
        const why = notADataCenterFiling(r.proposalname, r.proposaldescription, r.applicantname);
        return why ? leave(why) : true;
      })
      .map((r) => {
        const n = gensets(r.proposaldescription);
        // a one-word applicant ("Microsoft", "MICROSOFT") is a company; the shared rule wants a company word and would drop it
        const who = clean(r.applicantname);
        const applicant = who && /^[A-Za-z0-9&.]{3,}$/.test(who) ? [{ name: who === who.toUpperCase() ? titleCase(who) : who, role: 'applicant' }] : org(r.applicantname, 'applicant');
        r.proposalname = clean(r.proposalname) ?? `${clean(r.proposaldescription)?.slice(0, 60).replace(/\s+\S*$/, '')}…`;
        return makeSignal(SRC, `wa|${r.sepanumber}`, {
          type: 'env_review',
          date: day(r.leadagencyissuedate ?? r.publisheddate),
          title: `${clean(r.proposalname)}: Washington environmental review notice ${r.sepanumber} (${clean(r.leadagencyname)})`,
          url: r.separegisterlink?.url ?? 'https://apps.ecology.wa.gov/separ/Main/SEPA/Search.aspx',
          lat: r.sitelatitudedecimal,
          lon: r.sitelongitudedecimal,
          address: clean(r.siteline1address),
          city: titleCase(clean(r.sitecityname) ?? '') || null,
          county: titleCase(clean(r.countyname) ?? '') || null,
          state: 'WA',
          orgs: applicant,
          method: n ? 'extracted' : 'stated',
          facts: { site_name: clean(r.proposalname), permit_no: `SEPA ${r.sepanumber}`, local_file: clean(r.leadagencyfilenumber), status: clean(r.documenttypecode), generators: n, quote: noPeople(r.proposaldescription)?.slice(0, 320) },
        });
      });
  },
  // Minnesota: Environmental Quality Board review projects (EAW, EIS, AUAR) with coordinates.
  'Minnesota environmental review': async () => {
    const rows = await getJson(`https://web-api.pca.state.mn.us/eqb-submittal/projects/search/1500?pub-date-from=${new Date().getFullYear() - 3}-01-01&sort-dir=desc`, { ttlHours: 20, timeoutMs: 90000 });
    return rows
      .filter((r) => isDC(r.projectTitle, r.projectDetails?.projectSummary))
      .map((r) => {
        const sum = clean(r.projectDetails?.projectSummary) ?? '';
        const acres = num(/([\d,.]+)\s*acres/i.exec(sum)?.[1]?.replace(/,/g, ''));
        const loc = r.location ?? {};
        const county = [loc.counties ?? loc.county ?? []].flat()[0];
        return makeSignal(SRC, `mn|${r.siId ?? r.aiId}`, {
          type: 'env_review',
          date: day(r.monitorPubDate ?? r.searchDisplayMonitorPubDate),
          title: `${clean(r.projectTitle)}: Minnesota environmental review (${r.service ?? 'notice'})${acres ? `, ${acres.toLocaleString('en-US')} acres` : ''}`,
          url: `https://web-api.pca.state.mn.us/eqb-submittal/projects/details/${r.aiId}?si-id=${encodeURIComponent(r.siId ?? '')}`,
          lat: loc.latitude,
          lon: loc.longitude,
          city: clean(loc.municipality ?? loc.address?.city),
          county: clean(typeof county === 'string' ? county : county?.name),
          state: 'MN',
          method: 'extracted',
          facts: { site_name: clean(r.projectTitle), permit_no: `EQB ${r.aiId}`, acres, status: r.isCommentPeriodOpen === 'Y' ? 'comment period open' : clean(r.service), quote: noPeople(sum)?.slice(0, 320) },
        });
      });
  },
  // New York: Department of Environmental Conservation permit applications.
  'New York DEC permit applications': async () => {
    const rows = await socrata('https://data.ny.gov/resource/mbk7-f2r2.json', "(upper(facility) like '%DATA CENT%' OR upper(short_description) like '%DATA CENT%') AND date_received > '2021-01-01'");
    // One application appears once per party. Keep the row whose applicant is an organisation, so the company is not
    // lost to a row that names the person who signed.
    // The applicant field holds one party. The shared rule wants a company word; the privacy gate also knows names
    // such as "JP Morgan Chase Bank NA", and still refuses anything that could be a person.
    const party = (raw) => {
      const name = titleCase(clean(raw) ?? '');
      const strict = org(name, 'applicant');
      if (strict.length) return strict;
      const gated = name.split(' ').length >= 3 ? orgOnly(name) : null;
      return gated ? [{ name: gated, role: 'applicant' }] : [];
    };
    const byKey = new Map();
    for (const r of rows) {
      const k = `${r.application_id}|${r.permit_type}`;
      const prev = byKey.get(k);
      if (!prev || (!party(prev.applicant).length && party(r.applicant).length)) byKey.set(k, r);
    }
    return [...byKey.values()]
      .filter((r) => !dead(r.status))
      .filter((r) => {
        const why = notADataCenterFiling(r.facility, r.short_description, r.applicant);
        return why ? leave(why) : true;
      })
      .map((r) => {
        const air = /^air/i.test(r.permit_type ?? '');
        const issued = /issued/i.test(r.status ?? '');
        const place = nyPlace(r.location, r.town_or_city);
        const n = gensets(r.short_description);
        return makeSignal(SRC, `ny|${r.application_id}|${r.permit_type}`, {
          type: air ? (issued ? 'air_permit' : 'air_permit_pending') : 'env_review',
          date: day(r.date_received),
          title: `${titleCase(clean(r.facility) ?? '')}: New York DEC ${clean(r.permit_type)} application ${r.application_id} (${clean(r.status)?.toLowerCase()})`,
          url: `https://data.ny.gov/resource/mbk7-f2r2.json?application_id=${encodeURIComponent(r.application_id)}`,
          address: place.address,
          city: place.city,
          state: 'NY',
          orgs: party(r.applicant),
          method: n ? 'extracted' : 'stated',
          facts: { site_name: titleCase(clean(r.facility) ?? ''), permit_no: `NY DEC ${r.application_id}`, status: clean(r.status), generators: n, quote: noPeople(r.short_description)?.slice(0, 300) },
        });
      });
  },
  // North Carolina: air permit applications still in process.
  'North Carolina pending air permits': async () => {
    const q = new URLSearchParams({ where: "SIC=7374 OR UPPER(NAME) LIKE '%DATA%'", outFields: 'NAME,ADDRESS,CITY,COUNTY,APP_ID,RECV_DT,STATUS,SIC,APP_TYPE,PUB_NOTICE_DT,GEO_LOCATION_X,GEO_LOCATION_Y', returnGeometry: 'false', f: 'json' });
    const j = await getJson(`https://maps.deq.nc.gov/arcgis/rest/services/DEQ/ApplicationTracker/MapServer/0/query?${q}`, { ttlHours: 20, timeoutMs: 60000 });
    return (j.features ?? [])
      .map((f) => f.attributes)
      .filter((a) => a.SIC === 7374 || isDC(a.NAME))
      .filter((a) => {
        const why = notADataCenterFiling(a.NAME, '', a.NAME);
        return why ? leave(why) : true;
      })
      .map((a) =>
        makeSignal(SRC, `nc|${a.APP_ID}`, {
          type: 'air_permit_pending',
          date: day(a.RECV_DT),
          title: `${clean(a.NAME)}: North Carolina air permit application ${a.APP_ID} (${clean(a.APP_TYPE) ?? 'application'}, ${clean(a.STATUS)?.toLowerCase()})`,
          url: 'https://www.deq.nc.gov/accessdeq/permitting-transformation-program/application-tracker',
          lat: a.GEO_LOCATION_Y,
          lon: a.GEO_LOCATION_X,
          address: titleCase(clean(a.ADDRESS) ?? '') || null,
          city: titleCase(clean(a.CITY) ?? '') || null,
          county: clean(a.COUNTY),
          state: 'NC',
          orgs: org(String(a.NAME ?? '').split(' - ')[0], 'applicant'),
          facts: { site_name: clean(String(a.NAME ?? '').split(' - ').pop()), permit_no: `NC DAQ ${a.APP_ID}`, status: clean(a.STATUS), application_type: clean(a.APP_TYPE), public_notice: day(a.PUB_NOTICE_DT) },
        }),
      );
  },
  // Oregon: enterprise-zone certifications, the tax agreement every large Oregon data center signs.
  'Oregon enterprise zone certifications': async () => {
    const rows = await getJson('https://data.oregon.gov/resource/re77-krua.json?$limit=1000', { ttlHours: 24 * 3, timeoutMs: 60000 });
    return rows
      .filter((r) => r.cetified_business_firm && r.local_certification_date)
      // The programme also covers food plants, a brewery and a shipyard. Keep rows that say data center ("DC No. 2", "PDX 154", "Data Ctr.").
      .filter((r) => /\bDCs?\b|\bPDX\s?\d|\bdata\s*(cent(er|re)|ctr)/i.test(`${r.cetified_business_firm} ${r.facility_or ?? ''}`))
      .map((r) => {
        const firm = clean(r.cetified_business_firm);
        const invest = usd(r.estimated_investment_proposed);
        return makeSignal(SRC, `or|${firm}|${r.facility_or}|${r.local_certification_date}`, {
          type: 'incentive',
          date: day(r.local_certification_date),
          title: `${firm} ${clean(r.facility_or) ?? ''}: Oregon enterprise zone certification (${clean(r.enterprise_zone)})${invest ? `, proposed investment ${shortUsd(invest)}` : ''}`,
          url: 'https://data.oregon.gov/d/re77-krua',
          county: clean(r.county_or),
          state: 'OR',
          orgs: [{ name: firm.replace(/\s*\(.*\)$/, ''), role: 'owner' }],
          facts: { site_name: `${firm} ${clean(r.facility_or) ?? ''}`.trim(), cost_usd: invest, status: `exemption period ${clean(r.locally_set_exemption_period) ?? 'not stated'}`, tenant_hint: /\((.+)\)/.exec(firm)?.[1] ?? null },
        });
      });
  },
};

export const meta = {
  id: 'state_filings',
  name: 'State environmental reviews and pending permits',
  publisher: 'Washington Ecology, Minnesota EQB, New York DEC, North Carolina DEQ, Business Oregon',
  kind: 'Five state agency portals and map layers, each queried through its public API.',
  url: 'https://data.wa.gov/d/mmcb-z6jf',
  cadence: 'daily',
  geography: 'WA, MN, NY, NC, OR',
  what: 'Environmental review notices, pending air permits and incentive certifications for data centers, with the applicant, the site, and generator counts or acreage when the filing states them.',
  license: 'State open-data portals and public registers. Agency staff contact fields are not collected.',
  registry: ['wa_sepa_register', 'mn_eqb_env_review_projects', 'ny_dec_dart_permits', 'nc_deq_application_tracker', 'or_rural_enterprise_zone_facilities'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const k of Object.keys(left)) delete left[k];
  for (const [name, fn] of Object.entries(FEEDS)) {
    try {
      const got = await fn();
      counts[name] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${name} (${String(e.message).slice(0, 50)})`);
    }
  }
  log(`${JSON.stringify(counts)}${Object.keys(left).length ? `; left out ${JSON.stringify(left)}` : ''}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no feed answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Feeds that did not answer: ${failed.join('; ')}` : null };
}
