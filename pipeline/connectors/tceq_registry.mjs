// Texas: TCEQ's Central Registry. Every site that asks for an air permit (backup generators) or
// construction stormwater coverage becomes a "regulated entity" with a number. New data center entities
// show up here before most press coverage, usually under a project LLC.
import { getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { geocode, saveGeocodeCache } from '../lib/geo.mjs';
import { clean, isoDate, titleCase, isCrypto } from '../lib/util.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';

const SETS = ['msah-s2rv', '5eqq-7nad', '9iad-hrn8', 't34q-qzi3', 'tzyg-j7q4'];
const WHERE = "(indus_typ_cd like '51821%' OR indus_type_cd_name like '51821%' OR upper(reg_ent_name) like '%DATA CENTER%' OR upper(reg_ent_name) like '%DATACENTER%' OR upper(reg_ent_desc_txt) like '%DATA CENTER%') AND program_code in ('AIRNSR','STORM')";
const SELECT = 'ref_num_txt,reg_ent_name,re_phys_loc_addr_line_1,re_phys_loc_city,re_phys_loc_addr_county,reg_ent_desc_txt,princ_name,program_code,additional_id_text,additional_id_status,status_dt,affil_begin_dt';

// The search also returns every site that carries the data-processing industry code, and that code is on file for an
// oil company's site, a power station and a paper mill. A site is kept only when its own record says data center.
const SAYS_DC = /\bdata\s*cent(er|re)s?\b|\bdatacent(er|re)s?\b|\bdata (hosting|processing|storage)\b|\bcloud data\b|\bcomputer (data|processing)\b|\bcomputing\b|\bcomputer infrastructure\b/i;
const DC_OPERATOR = /^(skybox|edged|sdc[\s-]|stream\b|switch ltd|crusoe|msft\b|qts\b|edc fort worth)/i;
const DC_ORG_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);
// Crypto miners register as data centers. Named miners are left out, as is any record whose own text says mining.
const MINER = /\bmining\b|\bbitcoin\b|\bcryptocurrenc|\briot\b|\bwhinstone\b|\bmarathon digital\b|\bmara holdings\b|\bnydig\b|\bbitdeer\b|\bcleanspark\b/i;
// Another business, or a yard that serves a data center job but is not the data center.
const OTHER_BUSINESS = /\bpaper mill\b|\bflare\b|\b(chevron|exxon\w*|conocophillips|occidental|oxy|valero|marathon oil|pioneer natural)\b|\bbatch plant\b|\bcbp\b|\bready[\s-]?mix\b|\blaydown yard\b|\boffsites\b/i;
const POWER_SITE = /\bgenerating station\b|\bpower (plant|station)\b/i; // unless the name itself also says data center
const SAYS_DC_SHORT = /\bDC\b|\bDATA CENT\b/; // registry names are upper case: "MILAM COUNTY DC", "SAT14 DATA CENT SHELL"
const PERSON = /^[A-Za-z'-]+,\s+[A-Za-z]+(\s+[A-Za-z]\.?)?$/; // "SURNAME, FIRST": never stored
const OTHER_DESC = /\bready[\s-]?mix\b|\bconcrete production\b|\bfleet refuel/i;
// A builder or supplier on a stormwater row is working on the site; it is not the owner.
const BUILDER = /\bconstruction\b|\bcontracting\b|\bcontractors?\b|\bbuilders?\b|\bbuilding compan|\bexcavation\b|\bready[\s-]?mix\b|\bredi-mix\b|\bconcrete\b|\bjoint venture\b|\bengineering\b|\bfuels?\b|\bfueling\b|\bconsultants\b|\binfrastructure south\b|\bcompanies\b|\bstructure tone\b|\bmine service\b/i;

/**
 * Why a TCEQ regulated entity is left out, or null to keep it. Pure.
 * @param {{name:string, desc?:string, principals?:string[]}} e
 * @param {{mentions:(t:string)=>{type:string}[]}} [book] the organisation book
 */
export function notADataCenterSite({ name, desc, principals = [] }, book) {
  const n = clean(name) ?? '';
  const d = clean(desc) ?? '';
  const who = principals.filter(Boolean).join(' | ');
  if (isCrypto(n, d) || MINER.test(`${n} | ${d} | ${who}`)) return 'crypto mine';
  if (OTHER_BUSINESS.test(n) || OTHER_DESC.test(d) || (POWER_SITE.test(n) && !SAYS_DC.test(n))) return 'another business';
  if (SAYS_DC_SHORT.test(n) || SAYS_DC_SHORT.test(who)) return null;
  const operator = (t) => DC_OPERATOR.test(t) || (book?.mentions(t) ?? []).some((o) => DC_ORG_TYPES.has(o.type));
  if (SAYS_DC.test(n) || SAYS_DC.test(d) || SAYS_DC.test(who) || operator(n) || principals.some((p) => p && operator(p))) return null;
  return 'industry code only';
}

export const meta = {
  id: 'tceq_registry',
  name: 'Texas TCEQ regulated entities (data centers)',
  publisher: 'Texas Commission on Environmental Quality, via the Texas Open Data Portal',
  kind: "State regulator's registry, published as a table on the Texas open-data portal.",
  url: 'https://data.texas.gov/browse?q=TCEQ%20central%20registry',
  cadence: 'weekly',
  geography: 'Texas',
  what: 'Data center sites registered with TCEQ: air permits for generators (pending or active), construction stormwater coverage, the owner entity on file and the date the site was first registered.',
  license: 'Texas public information on the state open data portal. Organisation names only.',
  registry: ['tceq_central_registry_socrata'],
};

export async function run({ log }) {
  const byRn = new Map();
  const failed = [];
  for (const set of SETS) {
    try {
      const rows = await getJson(`https://data.texas.gov/resource/${set}.json?$select=${encodeURIComponent(SELECT)}&$where=${encodeURIComponent(WHERE)}&$limit=50000`, { ttlHours: 24 * 3, timeoutMs: 180000, retries: 1 });
      for (const r of rows) {
        if (!byRn.has(r.ref_num_txt)) byRn.set(r.ref_num_txt, { set, rows: [] });
        byRn.get(r.ref_num_txt).rows.push(r);
      }
    } catch {
      failed.push(set);
    }
  }
  const signals = [];
  let geocoded = 0;
  const book = await loadOrgBook();
  const left = {};
  for (const [rn, { set, rows }] of byRn) {
    const r0 = rows[0];
    const why = notADataCenterSite({ name: r0.reg_ent_name, desc: rows.map((r) => r.reg_ent_desc_txt).find(Boolean), principals: [...new Set(rows.map((r) => clean(r.princ_name)))] }, book);
    if (why) {
      left[why] = (left[why] ?? 0) + 1;
      continue;
    }
    const ids = (code, re) => [...new Set(rows.filter((r) => r.program_code === code && re.test(r.additional_id_status ?? '')).map((r) => r.additional_id_text).filter(Boolean))];
    const airPending = ids('AIRNSR', /PENDING/);
    const airActive = ids('AIRNSR', /ACTIVE/);
    const stormActive = ids('STORM', /ACTIVE|PENDING/);
    if (!airPending.length && !airActive.length && !stormActive.length) continue; // only cancelled or expired records
    const registered = isoDate(r0.status_dt);
    const old = registered && (Date.now() - new Date(registered)) / 86400e3 > 365 * 3;
    const type = airPending.length ? 'air_permit_pending' : airActive.length ? 'air_permit' : 'stormwater';
    const name = titleCase(clean(r0.reg_ent_name) ?? '');
    // One site carries several rows, each with its own principal: the owner on the air permit, a contractor on the
    // stormwater coverage. Prefer the air-permit principal, then the most common one.
    const mostCommon = (list) => {
      const m = new Map();
      for (const v of list) if (v) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    };
    const airPrinc = mostCommon(rows.filter((r) => r.program_code === 'AIRNSR').map((r) => clean(r.princ_name)));
    const anyPrinc = mostCommon(rows.map((r) => clean(r.princ_name)));
    // A bare "CADENCE" on a Texas stormwater row is a contractor's short name. It is not shown, because in this tool
    // it would be read as Cadence Design Systems.
    const usable = (p) => p && !/^cadence$/i.test(p) && !PERSON.test(p);
    const others = rows.map((r) => clean(r.princ_name)).filter((p) => usable(p) && !BUILDER.test(p));
    const first = (clean(r0.reg_ent_name) ?? '').split(/\s+/)[0]?.toLowerCase();
    // the party that shares the site's leading word ("DELL PARMER SOUTH CAMPUS" and "DELL INC") is the owner
    const named = others.find((p) => first && first.length > 2 && p.toLowerCase().split(/\s+/)[0] === first);
    const picked = [airPrinc, named, mostCommon(others)].find((p) => usable(p) && !BUILDER.test(p)) ?? [airPrinc, anyPrinc].find(usable) ?? null;
    const owner = orgOnly(picked); // organisations only
    const role = picked && BUILDER.test(picked) ? 'contractor' : 'applicant';
    const street = clean(r0.re_phys_loc_addr_line_1);
    const city = titleCase(clean(r0.re_phys_loc_city) ?? '') || null;
    const hit = street && city ? await geocode(`${street}, ${city}, TX`, 'TX') : null;
    if (hit) geocoded++;
    const parts = [
      airPending.length && `air permit${airPending.length > 1 ? 's' : ''} ${airPending.join(', ')} pending`,
      airActive.length && `${airActive.length} active air permit${airActive.length > 1 ? 's' : ''}`,
      stormActive.length && `construction stormwater ${stormActive.slice(0, 2).join(', ')}`,
    ].filter(Boolean);
    signals.push(
      makeSignal('tceq_registry', rn, {
        type,
        stage: old && !airPending.length && !stormActive.length ? 'S6' : null,
        date: registered,
        title: `${name}: registered with TCEQ as ${rn}; ${parts.join('; ')}${owner ? `. ${role === 'contractor' ? 'Contractor on file' : 'Party on file'}: ${titleCase(owner)}` : ''}`,
        url: `https://data.texas.gov/resource/${set}.json?ref_num_txt=${rn}`,
        lat: hit?.lat ?? null,
        lon: hit?.lon ?? null,
        loc: hit ? 'address' : null,
        address: street ? titleCase(street) : null,
        city,
        county: titleCase(clean(r0.re_phys_loc_addr_county) ?? '') || null,
        state: 'TX',
        orgs: owner ? [{ name: titleCase(owner), role }] : [],
        facts: { site_name: name, permit_no: `TCEQ ${rn}`, air_permits_pending: airPending.join(', ') || null, air_permits_active: airActive.join(', ') || null, stormwater: stormActive.join(', ') || null },
      }),
    );
  }
  await saveGeocodeCache();
  log(`${byRn.size} regulated entities, ${signals.length} with live or pending permits, ${geocoded} placed by street address; left out ${JSON.stringify(left)}${failed.length ? `; datasets that did not answer: ${failed.join(', ')}` : ''}`);
  return { signals, note: failed.length ? `Datasets that did not answer: ${failed.join(', ')}` : null };
}
