// PNNL IM3 Open Source Data Center Atlas: existing US facilities (derived from OpenStreetMap, ODbL).
// This is the "already operating" baseline, so the pipeline stands out against it.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, haversineM, STATES, isCrypto } from '../lib/util.mjs';

const URL_GJ = 'https://immm-sfa.github.io/datacenter-atlas/im3_datacenter_centroids.geojson';

// The atlas is built from OpenStreetMap tags, so it carries some things that are not data centers.
const MINER = /\bcryptomine|\bmining\b|\bblockfusion\b|\briot\b|\bmara\b|\bmarathon digital\b|\bbitcoin\b/i;
const OTHER_BUILDING = /\bcable landing\b|\brecords storage\b|\bvital records\b|\bemergency response\b|\boffice building\b|\bfamily history\b|\bschool\b/i;
const SHED_SQFT = 2000; // a mapped building smaller than this is an equipment hut or a server room, not a data center

/**
 * Why an atlas feature is left out, or null to keep it. Pure: p is the feature's properties.
 * @returns {string|null}
 */
export function notAnAtlasDataCenter(p) {
  const text = `${p.name ?? ''} ${p.operator ?? ''}`;
  if (p.state_abb && !STATES[String(p.state_abb).toUpperCase()]) return 'outside the fifty states';
  if (isCrypto(text) || MINER.test(text)) return 'crypto mine';
  if (OTHER_BUILDING.test(text)) return 'another kind of building';
  if (p.type === 'building' && p.sqft > 0 && p.sqft < SHED_SQFT) return 'building under 2,000 sq ft';
  return null;
}

/**
 * Names that the atlas gives to places far apart although the name itself points at one place
 * ("Data Center West - Eugene" on a building 190 km from Eugene). The name cannot be trusted on either,
 * so those records are shown under the operator only. Returns the set of such names.
 */
export function misplacedNames(features) {
  const byName = new Map();
  for (const f of features) {
    const name = clean(f.properties?.name);
    const c = f.geometry?.coordinates;
    if (!name || !c || !/\s[-\u2013]\s\S/.test(name)) continue; // only "Operator - Place" style names
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(c);
  }
  const out = new Set();
  for (const [name, pts] of byName) {
    if (pts.some((a) => pts.some((b) => haversineM(a[1], a[0], b[1], b[0]) > 50000))) out.add(name);
  }
  return out;
}

export const meta = {
  id: 'pnnl_atlas',
  name: 'PNNL IM3 data center atlas',
  publisher: 'Pacific Northwest National Laboratory (US DOE)',
  kind: "National laboratory's open dataset on GitHub, derived from OpenStreetMap.",
  url: 'https://github.com/IMMM-SFA/datacenter-atlas',
  cadence: 'monthly',
  geography: 'United States',
  what: 'Existing data center buildings and campuses with operator and county. The baseline of what is already built.',
  license: 'ODbL 1.0. Credit: PNNL IM3 Open Source Data Center Atlas; © OpenStreetMap contributors.',
  registry: ['pnnl_im3_data_center_atlas'],
};

export async function run({ log } = {}) {
  const gj = await getJson(URL_GJ, { ttlHours: 24 * 7, timeoutMs: 90000 });
  const signals = [];
  const left = {};
  const misplaced = misplacedNames(gj.features ?? []);
  for (const [i, f] of (gj.features ?? []).entries()) {
    const p = f.properties ?? {};
    const [lon, lat] = f.geometry?.coordinates ?? [p.lon, p.lat];
    const why = notAnAtlasDataCenter(p);
    if (why) {
      left[why] = (left[why] ?? 0) + 1;
      continue;
    }
    const name = misplaced.has(clean(p.name)) ? null : clean(p.name);
    const op = clean(p.operator);
    signals.push(
      makeSignal('pnnl_atlas', p.id ?? `${lat},${lon},${i}`, {
        type: 'tracker_dataset',
        stage: 'S6',
        date: null,
        title: `${name ?? op ?? 'Data center'}: existing facility in the PNNL atlas`,
        url: 'https://github.com/IMMM-SFA/datacenter-atlas',
        lat,
        lon,
        state: p.state_abb,
        county: p.county,
        orgs: op ? [{ name: op, role: 'operator' }] : [],
        facts: { status: 'operating', site_name: name && !/^data cent(er|re)$/i.test(name) ? name : null, footprint_sqft: p.sqft ? Math.round(p.sqft) : null },
      }),
    );
  }
  log?.(`${signals.length} of ${(gj.features ?? []).length} atlas features kept; left out ${JSON.stringify(left)}; ${misplaced.size} place-specific names found in two places and not used`);
  return { signals };
}
