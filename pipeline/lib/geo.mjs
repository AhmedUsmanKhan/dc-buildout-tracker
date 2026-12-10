// County lookup (point-in-polygon on Census cartographic boundaries) and a cached,
// rate-limited address geocoder (US Census Geocoder: free, keyless).
import path from 'node:path';
import { get, getJson } from './http.mjs';
import { STORE, OUT } from './paths.mjs';
import { FIPS_STATE, readJson, writeJson, inUS } from './util.mjs';

const COUNTIES_URL = 'https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json';

let counties = null; // [{fips, name, state, bbox, rings, cx, cy}]
let byKey = null;

export async function loadCounties() {
  if (counties) return counties;
  const gj = JSON.parse(await get(COUNTIES_URL, { ttlHours: 24 * 90 }));
  counties = [];
  byKey = new Map();
  for (const f of gj.features) {
    const st = FIPS_STATE[f.properties.STATE];
    if (!st) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let minX = 180, minY = 90, maxX = -180, maxY = -90, sx = 0, sy = 0, n = 0;
    for (const poly of polys) for (const [x, y] of poly[0]) {
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      sx += x; sy += y; n++;
    }
    const c = { fips: f.id, name: f.properties.NAME, state: st, bbox: [minX, minY, maxX, maxY], polys, cx: sx / n, cy: sy / n };
    counties.push(c);
    byKey.set(`${st}|${c.name.toLowerCase()}`, c);
  }
  // also publish for the app's county layer (pipeline output, public-domain Census geometry)
  await writeJson(path.join(OUT, 'counties.json'), gj);
  return counties;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function countyAt(lat, lon) {
  if (!counties || !inUS(lat, lon)) return null;
  for (const c of counties) {
    const [a, b, d, e] = c.bbox;
    if (lon < a || lon > d || lat < b || lat > e) continue;
    for (const poly of c.polys) {
      if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return c;
    }
  }
  return null;
}

export function countyByName(state, name) {
  if (!byKey || !state || !name) return null;
  const k = String(name).toLowerCase().replace(/\s+(county|parish|city)$/i, '').replace(/^st\.? /, 'st. ');
  return byKey.get(`${state}|${k}`) ?? byKey.get(`${state}|${k.replace('st. ', 'saint ')}`) ?? null;
}

// ---- geocoding -------------------------------------------------------------
let geoCache = null;
let geoBudget = 600;
const GEO_FILE = path.join(STORE, 'geocode.json');

export async function geocode(address, state) {
  if (!address) return null;
  geoCache ??= (await readJson(GEO_FILE, {}));
  const q = `${address}${state && !new RegExp(`\\b${state}\\b`).test(address) ? ', ' + state : ''}`.replace(/\s+/g, ' ').trim();
  if (q in geoCache) return geoCache[q];
  if (geoBudget-- <= 0) return null;
  let hit = null;
  try {
    const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(q)}&benchmark=Public_AR_Current&format=json`;
    const j = await getJson(url, { ttlHours: 24 * 365, timeoutMs: 20000, retries: 1 });
    const m = j?.result?.addressMatches?.[0];
    if (m) hit = { lat: +m.coordinates.y.toFixed(5), lon: +m.coordinates.x.toFixed(5), matched: m.matchedAddress };
  } catch { /* leave null; retried next run */ return null; }
  geoCache[q] = hit;
  return hit;
}

export async function saveGeocodeCache() {
  if (geoCache) await writeJson(GEO_FILE, geoCache);
}

// ---- places (town → point) ---------------------------------------------------
// US Census Gazetteer "places" file: public domain, one download. Lets a record that names only a
// town be put in the right county without calling a geocoder.
const PLACES_URL = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip';
let places = null; // `${ST}|${name}` → {lat, lon}
const placeKey = (name) =>
  String(name)
    .toLowerCase()
    .replace(/\s+(city and borough|city|town|village|cdp|borough|municipality|township|\(balance\)|consolidated government|metro government|unified government|urban county)\b.*$/i, '')
    .replace(/^st\.? /, 'st. ')
    .replace(/[^a-z0-9. ]/g, '')
    .trim();

export async function loadPlaces() {
  if (places) return places;
  places = new Map();
  try {
    const { unzipSync, strFromU8 } = await import('fflate');
    const zip = await get(PLACES_URL, { binary: true, ttlHours: 24 * 180, timeoutMs: 90000 });
    const files = unzipSync(new Uint8Array(zip));
    const txt = strFromU8(Object.values(files)[0], true);
    const lines = txt.split(/\r?\n/);
    const head = lines[0].split('\t').map((h) => h.trim());
    const iSt = head.indexOf('USPS');
    const iName = head.indexOf('NAME');
    const iLat = head.indexOf('INTPTLAT');
    const iLon = head.indexOf('INTPTLONG');
    for (const line of lines.slice(1)) {
      const c = line.split('\t');
      if (c.length < head.length) continue;
      const k = `${c[iSt].trim()}|${placeKey(c[iName])}`;
      if (!places.has(k)) places.set(k, { lat: +c[iLat], lon: +c[iLon] });
    }
  } catch (e) {
    console.warn(`place gazetteer not loaded: ${e.message}`);
  }
  return places;
}

/** Town centroid, or null. Call loadPlaces() first. */
export function placeLookup(city, state) {
  if (!places || !city || !state) return null;
  const first = String(city).split(/[(/;]|\s+-\s+/)[0];
  return places.get(`${String(state).toUpperCase()}|${placeKey(first)}`) ?? null;
}
