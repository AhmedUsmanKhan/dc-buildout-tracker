// Polite HTTP for connectors: per-host spacing, retries, and a disk cache so a
// re-run inside the TTL does not hit the publisher again.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './paths.mjs';

const CACHE_DIR = path.join(ROOT, 'data', 'cache', 'http');
const UA = 'Mozilla/5.0 (compatible; dc-buildout-tracker/0.1; public-records research)';
const lastHit = new Map();
const hostGap = new Map([
  ['api.gdeltproject.org', 6500],
  ['overpass-api.de', 4000],
  ['efts.sec.gov', 500],
  ['data.sec.gov', 500],
]);
const DEFAULT_GAP = 1100;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function wait(host) {
  const gap = hostGap.get(host) ?? DEFAULT_GAP;
  const prev = lastHit.get(host) ?? 0;
  const due = prev + gap;
  const now = Date.now();
  lastHit.set(host, Math.max(now, due));
  if (due > now) await sleep(due - now);
}

/**
 * Fetch a URL as text (or bytes with {binary:true}).
 * @param {string} url
 * @param {{ttlHours?:number, validate?:(data:any)=>boolean, binary?:boolean, headers?:Record<string,string>, method?:string, body?:string, timeoutMs?:number, retries?:number, gapMs?:number}} [opt]
 */
export async function get(url, opt = {}) {
  const { ttlHours = 20, binary = false, headers = {}, method = 'GET', body, timeoutMs = 45000, retries = 2, validate } = opt;
  const key = createHash('sha1').update(method + ' ' + url + (body ?? '')).digest('hex');
  const file = path.join(CACHE_DIR, key + (binary ? '.bin' : '.txt'));
  if (ttlHours > 0) {
    try {
      const s = await stat(file);
      if (Date.now() - s.mtimeMs < ttlHours * 3600e3) {
        return binary ? new Uint8Array(await readFile(file)) : await readFile(file, 'utf8');
      }
    } catch { /* not cached */ }
  }
  const host = new URL(url).host;
  if (opt.gapMs) hostGap.set(host, opt.gapMs);
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await wait(host);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        body,
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        signal: ctl.signal,
        redirect: 'follow',
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) {
        const e = new Error(`HTTP ${res.status} for ${url}`);
        e.fatal = true;
        throw e;
      }
      const data = binary ? new Uint8Array(await res.arrayBuffer()) : await res.text();
      // a 200 that is really an error page must not be cached or returned
      if (validate && !validate(data)) throw new Error(`Unexpected response from ${host}: ${String(data).slice(0, 80).replace(/\s+/g, ' ')}`);
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(file, data);
      return data;
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
      await sleep(2500 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function getJson(url, opt = {}) {
  const text = await get(url, opt);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Not JSON from ${url}: ${String(text).slice(0, 120)}`);
  }
}

/** Page through an ArcGIS FeatureServer/MapServer layer query. */
export async function arcgisQuery(layerUrl, params = {}, opt = {}) {
  const out = [];
  const pageSize = params.resultRecordCount ?? 1000;
  const max = opt.max ?? 20000;
  for (let offset = 0; offset < max; offset += pageSize) {
    const q = new URLSearchParams({
      where: '1=1',
      outFields: '*',
      returnGeometry: 'true',
      outSR: '4326',
      f: 'json',
      ...params,
      resultOffset: String(offset),
      resultRecordCount: String(pageSize),
    });
    // an error body sent with a 200 must not be cached, or every retry replays it
    const data = await getJson(`${layerUrl}/query?${q}`, { validate: (t) => !/^\s*\{\s*"error"/.test(t), ...opt });
    if (data.error) throw new Error(`ArcGIS error: ${JSON.stringify(data.error).slice(0, 200)}`);
    const feats = data.features ?? [];
    out.push(...feats);
    if (feats.length < pageSize && !data.exceededTransferLimit) break;
    if (feats.length === 0) break;
  }
  return out;
}
