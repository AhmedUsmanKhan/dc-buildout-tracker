// Property-tax incentives for data centers in Texas and Oregon.
// Texas: every city and county must report its Chapter 312 tax abatement agreements to the Comptroller.
// A reinvestment zone and abatement have to be approved before construction starts, so the agreement is
// an early, official record of who is building and where.
// Oregon: Business Oregon's yearly report of companies using a standard enterprise zone exemption, which
// in Hillsboro is almost entirely data centers. It confirms the operator and the size of the investment.
import { get, getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { clean, num, titleCase, DC_RE } from '../lib/util.mjs';
import { day, usd, shortUsd } from '../lib/permits.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';

const book = await loadOrgBook();
/** True when the owner name resolves to an organisation already in the curated list (for example a documented shell company). */
const knownOperator = (name) => !!book.resolve(name)?.known;

const SRC = 'incentives_tx_or';
const TX_CSV = 'https://assets.comptroller.texas.gov/open-data-files/ch312-abatement-detail.csv';
const OR_API = 'https://data.oregon.gov/resource/dw6g-iym3.json';

// Companies whose business is data centers, for records that give only the company name.
const OPERATOR = /\b(compass datacenters|equinix|cyrusone|qts|digital realty|coreweave|flexential|ntt global data|stack infrastructure|aligned data|vantage data|edgeconnex|cloudhq|skybox datacenters|stream data|sabey|lancium)\b/i;
// Bitcoin miners report under the same industry code as data centers; they are left out.
const MINER = /\b(bitcoin|crypto|mining|hash|galaxy|cipher|riot|marathon|bitdeer|core scientific)\b/i;
const today = () => new Date().toISOString().slice(0, 10);

async function texas() {
  const rows = parseCsv(await get(TX_CSV, { ttlHours: 24 * 5, timeoutMs: 180000 }));
  // the file has several lines per agreement (one per taxing unit, one per reporting year); fold them together
  const byRecord = new Map();
  for (const r of rows) {
    const id = clean(r['Record ID']);
    if (!id) continue;
    const g = byRecord.get(id) ?? { rows: [], naics: null, units: new Set() };
    g.rows.push(r);
    if (/^\d{4,6}$/.test(r['NAICS Code'] ?? '')) g.naics = r['NAICS Code'];
    if (clean(r['Taxing Unit Name'])) g.units.add(clean(r['Taxing Unit Name']));
    byRecord.set(id, g);
  }
  const out = [];
  for (const [id, g] of byRecord) {
    const r = g.rows[0];
    const zone = clean(r['Reinvestment Zone Name']) ?? '';
    const ownerRaw = clean(r['Property Owner Name']) ?? '';
    const coded = /^51821/.test(g.naics ?? ''); // 518210: data processing and hosting
    if (!(DC_RE.test(`${zone} ${ownerRaw}`) || OPERATOR.test(ownerRaw) || OPERATOR.test(zone) || (coded && knownOperator(ownerRaw)))) continue; // an industry code alone is not enough: it also covers crypto mines
    if (MINER.test(`${zone} ${ownerRaw}`)) continue;
    if (!/^(active|pending)$/i.test(r['Abatement Status'] ?? '')) continue; // expired and cancelled agreements are history
    const owner = orgOnly(ownerRaw.replace(/^city of [a-z ]+&\s*/i, ''));
    const lead = clean(r['Lead Taxing Unit Name']) ?? '';
    const isCounty = /county$/i.test(lead);
    const place = clean(lead.replace(/\s+(city|town|village|county)$/i, ''));
    const cad = /^([A-Za-z ]+?) CAD$/.exec(clean(r['CAD Name (Reporting Entity)']) ?? '')?.[1];
    const signed = day(r['Executed/Signed Date of Agreement']);
    const effective = day(r['Effective Date of Agreement']);
    const posted = day(r['Submission Date']);
    // An agreement is often reported to the Comptroller long after it is signed. The record is dated by the
    // later of the two, so lead time is never measured from a day the record was not yet public.
    const known = [signed, posted].filter((d) => d && d >= '1990-01-01' && d <= today()).sort();
    const first = num(String(g.rows.find((x) => /lead/i.test(x['Taxing Unit Type'] ?? ''))?.['Year 1 Abatement'] ?? '').replace('%', ''));
    out.push(
      makeSignal(SRC, `tx312|${id}`, {
        type: 'incentive',
        date: known.length ? known[known.length - 1] : null,
        title: `${owner ?? 'Data center project'}: property tax abatement agreement with ${isCounty ? lead : `the city of ${place}`}, Texas${signed && signed >= '1990-01-01' ? `, signed ${signed}` : ''}${first ? `, ${first}% abated in the first year` : ''}`,
        url: 'https://comptroller.texas.gov/economy/development/prop-tax/ch312/',
        city: isCounty ? null : place,
        county: isCounty ? place : (cad && !/ /.test(cad.trim()) ? cad : null),
        state: 'TX',
        orgs: owner ? [{ name: owner, role: 'owner' }] : [],
        facts: {
          site_name: DC_RE.test(zone) ? zone : null,
          permit_no: `Ch. 312 abatement record ${id}`,
          status: clean(r['Abatement Status'])?.toLowerCase(),
          reinvestment_zone: zone,
          signed: signed && signed >= '1990-01-01' ? signed : null,
          effective: effective && effective <= today() ? effective : null,
          posted,
          industry_code: g.naics,
          new_construction: /^y/i.test(r['New Construction'] ?? '') ? 'yes' : null,
          taxing_units: [...g.units].slice(0, 6).join('; ') || null,
          basis: DC_RE.test(`${zone} ${ownerRaw}`) ? 'the record names a data center' : coded ? 'reported under industry code 518210 (data processing and hosting)' : 'the owner is a data center operator',
        },
      }),
    );
  }
  return out;
}

async function oregon() {
  const rows = await getJson(`${OR_API}?$limit=2000`, { ttlHours: 24 * 5, timeoutMs: 90000 });
  const out = [];
  for (const r of rows) {
    const raw = clean(r.name_of_qualified_business) ?? '';
    if (!(DC_RE.test(raw) || OPERATOR.test(raw))) continue;
    // "CoreWeave Inc. (Digital Realty) (C)": the tenant, the landlord, and a letter or number telling projects apart
    const marks = [...raw.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim());
    const firm = orgOnly(clean(raw.replace(/\([^)]*\)/g, ' ')));
    const landlord = marks.map((m) => orgOnly(m)).find((m) => m && OPERATOR.test(m)) ?? null;
    const cost = usd(r.approximate_cost_of_related);
    const abated = usd(r.property_taxes_abated_6);
    const zone = clean(r.enterprise_zone_name);
    const began = clean(r.year_s_exemption_s_began);
    out.push(
      makeSignal(SRC, `or-ez|${r.reporting_year}|${raw}`, {
        type: 'incentive',
        date: null, // a yearly report: it carries tax years, not a filing date
        title: `${raw}: ${zone ?? 'Oregon'} enterprise zone property tax exemption, ${clean(r.property_tax_year) ?? r.reporting_year} tax year${cost ? `, investment of about ${shortUsd(cost)}` : ''}${abated ? `, ${shortUsd(abated)} of tax abated` : ''}`,
        url: `${OR_API}?name_of_qualified_business=${encodeURIComponent(raw)}`,
        city: zone && !/county|port|rural|area/i.test(zone) ? zone : null,
        county: clean(r.oregon_county),
        state: 'OR',
        orgs: [...(firm ? [{ name: firm, role: landlord ? 'tenant' : 'owner' }] : []), ...(landlord ? [{ name: landlord, role: 'owner' }] : [])],
        stage: 'S6', // an exemption is claimed on property already placed in service
        facts: {
          site_name: raw,
          permit_no: `Oregon enterprise zone report ${r.reporting_year}`,
          status: 'exemption in effect',
          enterprise_zone: zone,
          cost_usd: cost,
          taxes_abated_usd: abated,
          exemption_years: num(r.exemption_period_years_2),
          exemption_began: began,
          new_jobs: num(r.new_jobs_of_firm_in_zone),
        },
      }),
    );
  }
  return out;
}

const FEEDS = { 'Texas tax abatements': texas, 'Oregon enterprise zones': oregon };

export const meta = {
  id: SRC,
  name: 'Texas tax abatements and Oregon enterprise zone exemptions',
  publisher: 'Texas Comptroller of Public Accounts and Business Oregon',
  kind: "State comptroller's downloadable registry (CSV) of local tax abatements, and a state open-data table of enterprise zone exemptions.",
  url: 'https://comptroller.texas.gov/economy/development/prop-tax/ch312/',
  cadence: 'weekly',
  geography: 'Texas and Oregon',
  what: 'Texas: active city and county property tax abatement agreements for data centers, with the property owner, the taxing units, and the signing and reporting dates. Oregon: data center operators using a standard enterprise zone exemption, with the zone, the investment and the tax abated in the latest reporting year.',
  license: 'Texas public information and Oregon open data. The authorised-officer and contact fields in the Texas file are not read or stored.',
  registry: ['tx_comptroller_ch312_abatements', 'or_enterprise_zone_part_a_2026'],
};

export async function run({ log }) {
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [name, fn] of Object.entries(FEEDS)) {
    try {
      const got = await fn();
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
