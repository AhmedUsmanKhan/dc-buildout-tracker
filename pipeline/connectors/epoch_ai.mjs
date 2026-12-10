// Epoch AI "Frontier data centers": the largest AI campuses, with owner, user, builder and utility,
// plus a dated log of construction progress read from satellite imagery. CC BY.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { geocode } from '../lib/geo.mjs';
import { clean, num } from '../lib/util.mjs';

const BASE = 'https://epoch.ai/data/data_centers';
const PAGE = 'https://epoch.ai/data/data-centers';

// "Oracle #confident, OpenAI #likely" → names; speculative attributions are dropped, not shown as fact.
const names = (v) =>
  String(v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x && !/#speculative/i.test(x))
    .map((x) => clean(x.replace(/#\w+/g, '')))
    .filter(Boolean);

function stageOf(status, power) {
  const t = status.toLowerCase();
  if (power > 0 || /\b(operational|online|energi[sz]ed|in service|running)\b/.test(t)) return power > 0 ? 'S6' : 'S5';
  if (/\b(clearing|grading|foundation|steel|construction|walls?|roof|crane|chillers?|cooling|substation|turbines?|transformers?|building)\b/.test(t)) return 'S5';
  return null;
}

export const meta = {
  id: 'epoch_ai',
  name: 'Epoch AI frontier data centers',
  publisher: 'Epoch AI',
  kind: "Research non-profit's downloadable dataset (CSV), built from satellite images and filings.",
  url: PAGE,
  cadence: 'weekly',
  geography: 'United States (largest AI campuses)',
  what: 'The largest AI campuses with owner, user, construction company and utility, and a dated construction log read from satellite imagery.',
  license: 'CC BY. Credit: Epoch AI, “AI data centers”, epoch.ai.',
  registry: ['epoch_ai_frontier_data_centers', 'epoch_ai_data_center_timelines'],
};

export async function run({ log }) {
  const sites = parseCsv(await get(`${BASE}/data_centers.csv`, { ttlHours: 24 * 2 }));
  const timeline = parseCsv(await get(`${BASE}/data_center_timelines.csv`, { ttlHours: 24 * 2 }));
  const signals = [];
  const where = new Map();
  let placed = 0;
  for (const r of sites) {
    if (!/united states/i.test(r.Country)) continue;
    const addr = clean(r.Address);
    const m = /,\s*([^,]+),\s*([A-Z]{2})\s*\d{5}/.exec(addr ?? '');
    const state = m?.[2] ?? null;
    const city = m?.[1] ?? null;
    let pt = null;
    if (addr && state) pt = await geocode(addr.replace(/\s+\d{5}(-\d{4})?$/, ''), state);
    if (pt) placed++;
    const loc = { lat: pt?.lat ?? null, lon: pt?.lon ?? null, loc: pt ? 'address' : null, address: addr?.split(',')[0] ?? null, city, state };
    where.set(r.Name, loc);
    const mw = num(r['Current power (MW)']);
    const orgs = [
      ...names(r.Owner).map((name) => ({ name, role: 'owner' })),
      ...names(r.Users).map((name) => ({ name, role: 'tenant' })),
      ...names(r['Construction companies']).map((name) => ({ name, role: 'contractor' })),
      ...names(r['Energy companies']).map((name) => ({ name, role: 'utility' })),
    ];
    signals.push(
      makeSignal('epoch_ai', `site|${r.Name}`, {
        type: 'tracker_dataset',
        stage: mw > 0 ? 'S6' : 'S5',
        date: null,
        title: `${r.Name}: frontier AI campus tracked by Epoch AI${mw ? `, about ${Math.round(mw)} MW running` : ''}`,
        url: PAGE,
        ...loc,
        orgs,
        facts: {
          site_name: r.Name,
          mw: mw || null,
          mw_basis: mw ? 'Epoch AI estimate of power running today' : null,
          tenant_hint: names(r.Users)[0] ?? null,
          utility: names(r['Energy companies']).join(', ') || null,
          ai: true,
          status: mw > 0 ? 'partly operating' : 'under construction',
        },
      }),
    );
  }
  for (const t of timeline) {
    const loc = where.get(t['Data center']);
    if (!loc || !t.Date) continue;
    const power = num(t['Power (MW)']) ?? 0;
    const status = clean(t['Construction status']) ?? '';
    signals.push(
      makeSignal('epoch_ai', `tl|${t['Data center']}|${t.Date}`, {
        type: 'tracker_dataset',
        stage: stageOf(status, power),
        date: t.Date,
        title: `${t['Data center']}: ${status.slice(0, 180)}`,
        url: PAGE,
        ...loc,
        method: 'extracted',
        facts: { site_name: t['Data center'], buildings: num(t['Buildings operational']) || null, quote: status.slice(0, 300), observed_mw: power || null },
      }),
    );
  }
  log(`${placed} of ${where.size} US campuses geocoded from their street address`);
  return { signals, note: `${where.size} US campuses, ${signals.length - where.size} dated construction notes` };
}
