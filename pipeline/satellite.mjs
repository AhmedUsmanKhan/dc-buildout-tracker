// Satellite change score. For pipeline sites with a real location, compare two cloud-free Sentinel-2
// scenes from the same season (now and three years ago) and score how much the ground has changed
// against the land around it. Free and keyless through Microsoft Planetary Computer.
//
//   node pipeline/satellite.mjs --max=40        score up to 40 sites not checked in the last 30 days
//
// The score is a prompt to look at the imagery, not a measurement: the weights are hand-set
// (see sources/registry/satellite_recipes.md) and snow, fire scars or a new solar farm also score.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getJson } from './lib/http.mjs';
import { readJson, writeJson, today } from './lib/util.mjs';
import { STORE, OUT } from './lib/paths.mjs';

const STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const STATS = 'https://planetarycomputer.microsoft.com/api/data/v1/item/statistics';
const EXPR = '(B08-B04)/(B08+B04);((B11+B04)-(B08+B02))/((B11+B04)+(B08+B02));(B02+B03+B04)/3';
const NAMES = ['ndvi', 'bsi', 'bright'];
export const SAT = { half_deg: 0.008, years_back: 3, recheck_days: 30, window_days: 100 };
export const satKey = (lat, lon) => `${(+lat).toFixed(3)},${(+lon).toFixed(3)}`;

const day = (d) => d.toISOString().slice(0, 10);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const post = (url, body, ttlHours) => getJson(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, ttlHours, timeoutMs: 60000, retries: 1, gapMs: 900 });

async function bestScene(lat, lon, from, to) {
  for (const maxCloud of [10, 35]) {
    const j = await post(
      STAC,
      {
        collections: ['sentinel-2-l2a'],
        intersects: { type: 'Point', coordinates: [lon, lat] },
        datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
        query: { 'eo:cloud_cover': { lt: maxCloud } },
        sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
        limit: 1,
        fields: { include: ['id', 'properties.datetime', 'properties.eo:cloud_cover'], exclude: ['assets', 'links', 'geometry', 'bbox'] },
      },
      24 * 20,
    );
    const f = j.features?.[0];
    if (f) return { item: f.id, date: f.properties.datetime.slice(0, 10), cloud: Math.round(f.properties['eo:cloud_cover'] * 10) / 10 };
  }
  return null;
}

const box = (lat, lon, h) => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'Polygon', coordinates: [[[lon - h * 1.2, lat - h], [lon + h * 1.2, lat - h], [lon + h * 1.2, lat + h], [lon - h * 1.2, lat + h], [lon - h * 1.2, lat - h]]] },
});

async function stats(item, feature) {
  const q = new URLSearchParams({ collection: 'sentinel-2-l2a', item, expression: EXPR, asset_as_band: 'true', max_size: '512' });
  const j = await post(`${STATS}?${q}`, feature, 24 * 365);
  const s = Object.values(j?.properties?.statistics ?? {});
  if (s.length < 3) throw new Error('statistics missing');
  return Object.fromEntries(NAMES.map((n, i) => [n, s[i]]));
}

const ring = (big, small, k) => {
  const n = big[k].count - small[k].count;
  return n > 0 ? (big[k].sum - small[k].sum) / n : NaN;
};

/** Score one point. Returns the stored result object, or null when no clear pair of scenes exists. */
export async function scorePoint(lat, lon, now = new Date()) {
  const afterTo = now;
  const afterFrom = new Date(now.getTime() - SAT.window_days * 86400e3);
  const shift = (d) => new Date(Date.UTC(d.getUTCFullYear() - SAT.years_back, d.getUTCMonth(), d.getUTCDate()));
  const after = await bestScene(lat, lon, day(afterFrom), day(afterTo));
  const before = await bestScene(lat, lon, day(shift(afterFrom)), day(shift(afterTo)));
  if (!after || !before) return null;
  const out = {};
  for (const [tag, sc] of [['before', before], ['after', after]]) {
    const site = await stats(sc.item, box(lat, lon, SAT.half_deg));
    const big = await stats(sc.item, box(lat, lon, SAT.half_deg * 3));
    out[tag] = { ...sc, site, ctrl: Object.fromEntries(NAMES.map((k) => [k, ring(big, site, k)])) };
  }
  const d = (k) => out.after.site[k].mean - out.before.site[k].mean - (out.after.ctrl[k] - out.before.ctrl[k]);
  const texture = (out.after.site.bright.std - out.before.site.bright.std) / Math.max(out.before.site.bright.std, 1);
  const raw = -d('ndvi') / 0.15 + d('bsi') / 0.1 + d('bright') / 400 + clamp(texture, -1, 3) / 1.5;
  if (!Number.isFinite(raw)) return null;
  const score = clamp(Math.round(25 * raw), 0, 100);
  const label =
    score >= 60 ? `Strong ground change since ${before.date.slice(0, 4)}: the site has been cleared or built on, well beyond what the surrounding land shows.`
    : score >= 30 ? `Some ground change since ${before.date.slice(0, 4)}: part of the site looks cleared or built on.`
    : `No clear ground change since ${before.date.slice(0, 4)} compared with the surrounding land.`;
  return {
    before: { date: before.date, item: before.item, ndvi: +out.before.site.ndvi.mean.toFixed(3), cloud: before.cloud },
    after: { date: after.date, item: after.item, ndvi: +out.after.site.ndvi.mean.toFixed(3), cloud: after.cloud },
    delta: +d('ndvi').toFixed(3),
    bright: Math.round(d('bright')),
    texture: +texture.toFixed(2),
    score,
    label,
    checked: today(),
  };
}

/** Score the best-fit pipeline sites from the last build. */
export async function scoreSites({ max = 40, log = console.log } = {}) {
  const sites = (await readJson(path.join(OUT, 'sites.json'), [])) ?? [];
  const file = path.join(STORE, 'satellite.json');
  const store = (await readJson(file, {})) ?? {};
  const stale = (k) => !store[k] || (Date.now() - new Date(store[k].checked)) / 86400e3 > SAT.recheck_days;
  const todo = sites.filter((s) => s.ds !== 'live' && (s.loc === 'exact' || s.loc === 'address') && stale(satKey(s.lat, s.lon))).slice(0, max);
  let done = 0;
  let none = 0;
  let failed = 0;
  for (const s of todo) {
    const k = satKey(s.lat, s.lon);
    try {
      const r = await scorePoint(s.lat, s.lon);
      if (r) { store[k] = r; done++; } else { store[k] = { score: null, label: 'No clear pair of scenes was available for this site.', checked: today(), before: null, after: null, delta: null }; none++; }
    } catch (e) {
      failed++;
      if (failed >= 6 && done === 0) { log(`imagery service is not answering (${String(e.message).slice(0, 80)}); stopping`); break; }
    }
    if ((done + none) % 10 === 0 && done + none > 0) await writeJson(file, store);
  }
  await writeJson(file, store);
  log(`satellite: ${done} sites scored, ${none} without a clear scene pair, ${failed} failed; ${Object.keys(store).length} on file`);
  return { done, none, failed, total: Object.keys(store).length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const max = Number(process.argv.find((a) => a.startsWith('--max='))?.slice(6) ?? 40);
  await scoreSites({ max });
}
