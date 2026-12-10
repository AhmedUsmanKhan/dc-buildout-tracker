// OpenStreetMap data centers (existing, under construction, proposed) via the Overpass API.
// Buildings are grouped into campuses per operator so one campus is one signal.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { normName } from '../lib/orgs.mjs';
import { num } from '../lib/util.mjs';

export const meta = {
  id: 'osm',
  name: 'OpenStreetMap data centers',
  publisher: 'OpenStreetMap contributors',
  kind: 'Community-edited world map, queried live through its free public search service.',
  url: 'https://wiki.openstreetmap.org/wiki/Tag:telecom=data_center',
  cadence: 'weekly',
  geography: 'United States',
  what: 'Mapped data center buildings, including ones tagged as under construction or proposed, with operator and power tags where mappers added them.',
  license: 'ODbL 1.0. © OpenStreetMap contributors.',
  registry: ['osm_overpass_data_centers'],
};

// Public Overpass instances, tried in order. Some refuse shared or cloud IP ranges, so there are several.
const ENDPOINTS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter'];
// Four boxes cover the contiguous US, Alaska and Hawaii without one giant query.
const BOXES = [
  [24, -125, 50, -104],
  [24, -104, 37, -87],
  [37, -104, 50, -87],
  [24, -87, 37.5, -66],
  [37.5, -87, 50, -66],
  [18, -180, 72, -129],
];
const KEYS = ['telecom', 'building', 'construction', 'proposed', 'construction:telecom', 'proposed:telecom', 'construction:building', 'proposed:building', 'planned:telecom'];

const query = ([s, w, n, e]) => `[out:json][timeout:170];(${KEYS.map((k) => `nwr["${k}"="data_center"](${s},${w},${n},${e});`).join('')});out tags center;`;

function parseMW(v) {
  if (!v) return null;
  const m = String(v).match(/([\d.,]+)\s*(GW|MW|kW)?/i);
  if (!m) return null;
  const n = num(m[1]);
  if (n === null) return null;
  const u = (m[2] ?? 'MW').toUpperCase();
  return u === 'GW' ? n * 1000 : u === 'KW' ? n / 1000 : n;
}

export async function run({ log }) {
  const elements = new Map();
  for (const box of BOXES) {
    let text = null;
    let err;
    for (const ep of ENDPOINTS) {
      try {
        text = await get(ep, { method: 'POST', body: 'data=' + encodeURIComponent(query(box)), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, ttlHours: 24 * 3, timeoutMs: 200000, retries: 2, gapMs: 6000, validate: (t) => t.trimStart().startsWith('{') && t.includes('"elements"') });
        break;
      } catch (e) {
        err = e;
        log(`${new URL(ep).host} failed for box ${box.join(',')}: ${String(e.message).slice(0, 120)}`);
      }
    }
    if (!text) throw err;
    for (const el of JSON.parse(text).elements ?? []) elements.set(`${el.type}/${el.id}`, el);
  }
  log(`${elements.size} OSM features`);

  // group into campuses: same operator within ~0.006° (~600 m) cells, or the feature alone
  const groups = new Map();
  for (const [key, el] of elements) {
    const t = el.tags ?? {};
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat === undefined) continue;
    const planned = !!(t.proposed || t['proposed:telecom'] || t['proposed:building'] || t['planned:telecom']);
    const building = t.building === 'construction' || !!(t.construction || t['construction:telecom'] || t['construction:building']);
    const status = building ? 'construction' : planned ? 'proposed' : 'existing';
    const op = t.operator ?? t.owner ?? null;
    const cell = `${Math.round(lat / 0.006)}|${Math.round(lon / 0.006)}`;
    const gk = `${status}|${op ? normName(op) : key}|${op ? cell : ''}`;
    if (!groups.has(gk)) groups.set(gk, { status, op, owner: t.owner ?? null, members: [] });
    groups.get(gk).members.push({ key, lat, lon, t });
  }

  const signals = [];
  for (const [gk, g] of groups) {
    const lat = g.members.reduce((a, m) => a + m.lat, 0) / g.members.length;
    const lon = g.members.reduce((a, m) => a + m.lon, 0) / g.members.length;
    const first = g.members[0];
    const fac = g.members.map((m) => parseMW(m.t['input:electricity'])).filter((x) => x !== null);
    const it = g.members.map((m) => parseMW(m.t.it_power)).filter((x) => x !== null);
    const mw = fac.length ? fac.reduce((a, b) => a + b, 0) : it.length ? it.reduce((a, b) => a + b, 0) : null;
    const names = [...new Set(g.members.map((m) => m.t.name).filter(Boolean))];
    const named = names.find((n) => !/^\d/.test(n)) ?? null;
    const addr = first.t['addr:housenumber'] && first.t['addr:street'] ? `${first.t['addr:housenumber']} ${first.t['addr:street']}` : null;
    const type = g.status === 'existing' ? 'osm_existing' : 'osm_construction';
    const n = g.members.length;
    signals.push(
      makeSignal('osm', gk + '|' + first.key, {
        type,
        stage: g.status === 'proposed' ? 'S2' : undefined,
        date: null,
        title: `${g.op ?? 'Data center'}${named ? ' · ' + (n > 1 ? named.replace(/\s+\S*\d+\S*$/, '') : named) : ''}: ${n} building${n > 1 ? 's' : ''} mapped as ${g.status === 'existing' ? 'a data center' : g.status === 'construction' ? 'under construction' : 'proposed'}`,
        url: `https://www.openstreetmap.org/${first.key}`,
        lat,
        lon,
        address: addr,
        city: first.t['addr:city'] ?? null,
        state: first.t['addr:state']?.length === 2 ? first.t['addr:state'] : null,
        orgs: [g.op ? { name: g.op, role: 'operator' } : null, g.owner && g.owner !== g.op ? { name: g.owner, role: 'owner' } : null].filter(Boolean),
        facts: {
          mw,
          mw_basis: mw ? (fac.length ? 'OpenStreetMap power tags (community-mapped)' : 'OpenStreetMap IT-load tags (community-mapped)') : null,
          buildings: n,
          status: g.status,
          site_name: n === 1 && named && g.op && !named.toLowerCase().includes(g.op.toLowerCase().split(' ')[0]) ? `${g.op} ${named}` : n === 1 ? named : null,
        },
      }),
    );
  }
  return { signals, note: `${elements.size} mapped features grouped into ${signals.length} campuses` };
}
