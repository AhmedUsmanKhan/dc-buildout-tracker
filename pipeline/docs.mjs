#!/usr/bin/env node
// Writes SOURCES.md from the source catalogue (sources/registry/*.yaml) and the connectors.
// Run with `npm run docs:sources`. Nothing here is typed by hand, so the document cannot drift
// from what the pipeline actually uses.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = path.join(ROOT, 'sources', 'registry');

const CATEGORY = {
  power_grid: 'Power and grid', utility_disclosure: 'Power and grid', puc_docket: 'Power and grid', infrastructure: 'Power and grid',
  air_permit: 'Environmental permits', stormwater: 'Environmental permits', water: 'Environmental permits', tanks: 'Environmental permits', other_permit: 'Environmental permits', env_review: 'Environmental permits', federal_review: 'Environmental permits', facility_registry: 'Environmental permits',
  building_permit: 'Building permits and design registrations', project_registration: 'Building permits and design registrations',
  land_application: 'Land use, zoning and parcels', parcel: 'Land use, zoning and parcels', agenda: 'Land use, zoning and parcels', siting: 'Land use, zoning and parcels',
  incentive: 'Incentives and economic development', econ_dev: 'Incentives and economic development',
  aviation: 'Aviation (crane and structure notices)',
  seed_dataset: 'Existing-facility and tracker datasets', registry: 'Existing-facility and tracker datasets', gov_inventory: 'Existing-facility and tracker datasets',
  news: 'News and press', press_release: 'News and press', social: 'News and press',
  corporate_filing: 'Company filings, jobs and stakeholders', corporate_registry: 'Company filings, jobs and stakeholders', jobs: 'Company filings, jobs and stakeholders', stakeholder: 'Company filings, jobs and stakeholders', finance: 'Company filings, jobs and stakeholders',
  satellite: 'Satellite and imagery', imagery_basemap: 'Satellite and imagery',
  risk_policy: 'Policy and risk', unconventional: 'Unconventional signals', geocoding: 'Geocoding and boundaries', boundary: 'Geocoding and boundaries', other: 'Other',
};
const ORDER = ['Power and grid', 'Environmental permits', 'Building permits and design registrations', 'Land use, zoning and parcels', 'Incentives and economic development', 'Aviation (crane and structure notices)', 'Satellite and imagery', 'Unconventional signals', 'Company filings, jobs and stakeholders', 'News and press', 'Existing-facility and tracker datasets', 'Policy and risk', 'Geocoding and boundaries', 'Other'];
const TRUST = { primary_gov: 'Government record', iso_rto: 'Grid operator', utility: 'Utility', national_lab: 'National lab', research_org: 'Research group', open_community: 'Open community data', industry_body: 'Industry body', company: 'Company', trade_press: 'Trade press', local_press: 'Local press', commercial_free_tier: 'Commercial, free tier' };
const TIER = { P0: 'Core', P1: 'Useful', P2: 'Backup', dead: 'Retired' };

const cell = (v) => String(v ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
const short = (v, n) => { const s = cell(v); return s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : s; };

async function registry() {
  const rows = [];
  for (const f of (await readdir(REGISTRY)).filter((x) => x.endsWith('.yaml'))) {
    const doc = YAML.parse(await readFile(path.join(REGISTRY, f), 'utf8'));
    for (const r of Array.isArray(doc) ? doc : (doc?.sources ?? [])) if (r?.id && r?.name) rows.push(r);
  }
  return rows;
}

async function connectors() {
  const dir = path.join(ROOT, 'pipeline', 'connectors');
  const out = [];
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.mjs') && !x.startsWith('_')).sort()) {
    const mod = await import(path.join(dir, f));
    if (mod.meta) out.push(mod.meta);
  }
  return out;
}

const rows = await registry();
const conns = await connectors();
let health = {};
try { health = JSON.parse(await readFile(path.join(ROOT, 'data', 'store', 'health.json'), 'utf8')); } catch { /* no run yet */ }

const verified = rows.filter((r) => r.verified === true);
const wired = new Set(conns.flatMap((c) => c.registry ?? []));
const today = new Date().toISOString().slice(0, 10);

const L = [];
L.push('# Sources');
L.push('');
L.push(`Generated ${today} by \`npm run docs:sources\` from \`sources/registry/*.yaml\` and \`pipeline/connectors/\`. Do not edit by hand.`);
L.push('');
L.push(`- **${rows.length} sources catalogued**, all free to read.`);
L.push(`- **${verified.length} verified**: fetched during research, with the response checked and a sample saved under \`data/raw/\`.`);
L.push(`- **${conns.length} live connectors** read ${wired.size} of those sources on every refresh.`);
L.push('');
L.push('"Verified" means the endpoint answered from the research machine and returned the fields described. Sources that are not verified were found and described but did not answer (often because the host refuses connections from outside the United States), or need a step that was out of scope, such as a free account.');
L.push('');
L.push('## How much each kind of source can be trusted');
L.push('');
L.push('| Kind | Catalogued | Verified |');
L.push('|---|---:|---:|');
for (const [k, label] of Object.entries(TRUST)) {
  const all = rows.filter((r) => r.trust === k);
  if (all.length) L.push(`| ${label} | ${all.length} | ${all.filter((r) => r.verified === true).length} |`);
}
L.push('');
L.push('The tracker ranks evidence in that order. A government filing outranks a tracker dataset, which outranks a press report. Megawatts taken from a filing are shown as "filed"; megawatts from a press report or tracker are shown as "announced"; megawatts worked out from generator counts or floor area are shown as "estimated".');
L.push('');
L.push('## Live connectors');
L.push('');
L.push('Each connector is one file in `pipeline/connectors/`. A connector that fails keeps its last good data and is marked on the Sources page of the app.');
L.push('');
L.push('| Connector | Publisher | What it gives | Coverage | Refresh | Signals in last run | Licence and terms |');
L.push('|---|---|---|---|---|---:|---|');
for (const c of conns) {
  const h = health[c.id];
  L.push(`| [${cell(c.name)}](${c.url}) | ${cell(c.publisher)} | ${short(c.what, 190)} | ${cell(c.geography)} | ${cell(c.cadence)} | ${h ? `${h.signals ?? 0}${h.ok === false ? ' (last run failed)' : ''}` : 'not run yet'} | ${short(c.license, 170)} |`);
}
L.push('');
L.push('## Licence decisions');
L.push('');
L.push('Sources that are free to read are not all free to reuse. These are the ones where the terms changed what was built.');
L.push('');
L.push('| Source | Decision | Why |');
L.push('|---|---|---|');
L.push('| PeeringDB | Not used | Its acceptable-use policy does not allow building a derived commercial database. |');
L.push('| FracTracker data center tracker | Used, marked non-commercial | Published CC BY-NC. Fine for a prototype; needs a licence or removal before any commercial use. |');
L.push('| Piedmont Environmental Council Virginia map | Catalogued only | No reuse licence stated. The same facts are read from Virginia DEQ instead. |');
L.push('| Google News RSS | Not used | Terms restrict automated reuse. GDELT and publisher RSS feeds are used instead. |');
L.push('| PJM Data Miner | Not used | Needs a subscription key; the project uses no keys. PJM planning documents posted in public are read instead. |');
L.push('| Esri Wayback, EOX cloudless mosaics | Not used | Non-commercial or internal-use terms. Sentinel-2 and NAIP from Microsoft Planetary Computer are used instead. |');
L.push('| OpenStreetMap | Used with credit | ODbL. Credit shown in the app; the main Overpass server is not hammered (one cached query, mirror fallback). |');
L.push('| Virginia generator inventory (Better Data Center Project) | Used with credit | CC BY 4.0. |');
L.push('| EPA ECHO | Used at low volume | Public data; the documented API is called a few times per refresh, with a cache. |');
L.push('| LinkedIn, login-walled permit portals | Never read | Out of bounds by the project rules: no login-walled scraping, no personal data. |');
L.push('');
L.push('Personal data: contact names, e-mail addresses and phone numbers that appear in source files are never requested where the API allows choosing fields, and are dropped before storage where it does not. Only organisations are stored.');
L.push('');
L.push('## Full catalogue');
L.push('');
L.push('Status: **live** = read by a connector on every refresh; **verified** = answered during research, not yet wired; **found** = described but did not answer from the research machine. Priority: Core, Useful, Backup, Retired.');
for (const group of ORDER) {
  const list = rows.filter((r) => (CATEGORY[r.category] ?? 'Other') === group);
  if (!list.length) continue;
  list.sort((a, b) => Number(wired.has(b.id)) - Number(wired.has(a.id)) || Number(b.verified === true) - Number(a.verified === true) || String(a.tier).localeCompare(String(b.tier)) || a.name.localeCompare(b.name));
  L.push('');
  L.push(`### ${group} (${list.length}, ${list.filter((r) => r.verified === true).length} verified)`);
  L.push('');
  L.push('| Source | Publisher | Coverage | Status | Priority | What it signals | Licence |');
  L.push('|---|---|---|---|---|---|---|');
  for (const r of list) {
    const status = wired.has(r.id) ? '**live**' : r.verified === true ? 'verified' : 'found';
    L.push(`| ${r.url ? `[${short(r.name, 80)}](${cell(r.url)})` : short(r.name, 80)} | ${short(r.publisher, 40)} | ${short(r.geography ?? r.state, 30)} | ${status} | ${TIER[r.tier] ?? ''} | ${short(r.lead_time_signal, 150)} | ${short(r.license_terms, 90)} |`);
  }
}
L.push('');

await writeFile(path.join(ROOT, 'SOURCES.md'), L.join('\n'));
console.log(`SOURCES.md written: ${rows.length} catalogued, ${verified.length} verified, ${conns.length} connectors, ${wired.size} catalogue entries wired`);
