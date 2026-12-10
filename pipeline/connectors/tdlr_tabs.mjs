// Texas TDLR "TABS" registrations. Any commercial project over $50,000 in Texas must be registered
// for accessibility review before construction, and the registration names the owner and the design
// firm of record. This is the best free source of "who is designing it" in Texas.
import { get, getJson } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { geocode, saveGeocodeCache } from '../lib/geo.mjs';
import { clean, num, today } from '../lib/util.mjs';
import { day, usd, shortUsd, isDC } from '../lib/permits.mjs';

const SEARCH = 'https://www.tdlr.texas.gov/TABS/Search/SearchProjects';
const PAGE = 'https://www.tdlr.texas.gov/TABS/Search/Project/';
const MIN_COST = 5_000_000;
const SINCE = `${new Date().getFullYear() - 4}-01-01`;
const DETAIL_BUDGET = 600;
// The state site answers slowly (about five seconds a page). Each run spends at most this long on
// project pages; pages already read are cached and cost nothing, so coverage grows run over run.
const DETAIL_SECONDS = 420;

export const meta = {
  id: 'tdlr_tabs',
  name: 'Texas design registrations (TDLR TABS)',
  publisher: 'Texas Department of Licensing and Regulation',
  kind: "State licensing agency's project search website, read from its public result pages.",
  url: 'https://www.tdlr.texas.gov/TABS/Search',
  cadence: 'daily',
  geography: 'Texas',
  what: 'Data center projects registered before construction: owner, design firm of record, estimated cost, square footage, scope of work and planned start and finish.',
  license: 'Texas public record. Organisation names only; contact names and phone numbers on the page are not collected.',
  registry: ['tdlr_tabs_search', 'tdlr_tabs_project_detail'],
};

const unescape = (s) => s.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ');
/** All <dd> values that follow a <dt> label on the project page. */
function field(html, label) {
  const i = html.indexOf(`<dt>${label}:</dt>`);
  if (i < 0) return [];
  const rest = html.slice(i + label.length + 10);
  const end = rest.search(/<dt>|<\/dl>/);
  return [...rest.slice(0, end < 0 ? 600 : end).matchAll(/<dd>([\s\S]*?)<\/dd>/g)].map((m) => clean(unescape(m[1]))).filter(Boolean);
}

async function search(key, term) {
  const rows = [];
  for (let start = 0; start < 2000; start += 100) {
    const body = `draw=1&start=${start}&length=100&order%5B0%5D%5Bcolumn%5D=3&order%5B0%5D%5Bdir%5D=desc&columns%5B3%5D%5Bdata%5D=ProjectCreatedOn&columns%5B3%5D%5Borderable%5D=true&${key}=${encodeURIComponent(term)}`;
    const j = await getJson(SEARCH, {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: 'https://www.tdlr.texas.gov/TABS/Search' },
      ttlHours: 20,
      timeoutMs: 60000,
      gapMs: 1200,
    });
    rows.push(...(j.data ?? []));
    if ((j.data ?? []).length < 100) break;
  }
  return rows;
}

export async function run({ log }) {
  const found = new Map();
  for (const [key, term] of [['ProjectName', 'data center'], ['FacilityName', 'data center'], ['ProjectName', 'datacenter']]) {
    for (const r of await search(key, term)) found.set(r.ProjectNumber, r);
  }
  const rows = [...found.values()]
    .filter((r) => (r.EstimatedCost ?? 0) >= MIN_COST && String(r.ProjectCreatedOn).slice(0, 10) >= SINCE && isDC(r.ProjectName, r.FacilityName))
    .sort((a, b) => String(b.ProjectCreatedOn).localeCompare(String(a.ProjectCreatedOn)));
  const now = today();
  const signals = [];
  let budget = DETAIL_BUDGET;
  const started = Date.now();
  let detailed = 0;
  let placed = 0;
  for (const r of rows) {
    const no = r.ProjectNumber;
    const registered = String(r.ProjectCreatedOn).slice(0, 10);
    const ageDays = (new Date(now) - new Date(registered)) / 86400e3;
    let html = null;
    if (budget-- > 0 && Date.now() - started < DETAIL_SECONDS * 1000) {
      try {
        html = await get(`${PAGE}${no}`, { ttlHours: ageDays < 60 ? 24 * 6 : 24 * 90, timeoutMs: 45000, retries: 1, gapMs: 1200, validate: (t) => t.includes('project-details') });
        detailed++;
      } catch { /* keep the search row; details are picked up on a later run */ }
    }
    const f = (label) => (html ? field(html, label) : []);
    const owner = orgOnly(f('Owner Name')[0]); // organisations only: a private person's name is dropped
    const designer = orgOnly(f('Design Firm Name')[0]);
    const tenant = orgOnly(f('Tenant Name')[0]);
    const addr = f('Location Address');
    const county = f('Location County')[0];
    const scope = f('Scope of Work')[0];
    // The page prints "189,060 ft2": take the leading number only, never the 2 of the unit.
    const sqft = num((/^\s*([\d,]+(?:\.\d+)?)/.exec(String(f('Square Footage')[0] ?? ''))?.[1] ?? '').replace(/,/g, ''));
    const workType = f('Type of Work')[0];
    const status = f('Current Status')[0];
    const cityLine = /^(.*?),\s*TX\b/.exec(addr[1] ?? '')?.[1];
    const hit = addr[0] && cityLine ? await geocode(`${addr[0]}, ${cityLine}, TX`, 'TX') : null;
    if (hit) placed++;
    const cost = usd(r.EstimatedCost);
    const mw = num(/(\d+(?:\.\d+)?)\s?MW\b/i.exec(`${r.ProjectName} ${r.FacilityName} ${scope ?? ''}`)?.[1]);
    // "Review Complete" only means the plan review is done. The building is finished when the inspection is.
    const closed = /project closed|inspection complete/i.test(status ?? '');
    const name = clean(r.ProjectName);
    signals.push(
      makeSignal('tdlr_tabs', no, {
        type: 'site_plan',
        stage: closed ? 'S6' : null,
        date: registered,
        title: `${name}: registered with Texas TDLR${cost ? `, estimated cost ${shortUsd(cost)}` : ''}${designer ? `, design firm ${designer}` : ''}${owner ? `, owner ${owner}` : ''}`,
        url: `${PAGE}${no}`,
        lat: hit?.lat ?? null,
        lon: hit?.lon ?? null,
        loc: hit ? 'address' : null,
        address: addr[0] ?? null,
        city: cityLine ?? null,
        county: county ?? null,
        state: 'TX',
        orgs: [owner && { name: owner, role: 'owner' }, designer && { name: designer, role: 'architect' }, tenant && { name: tenant, role: 'tenant' }].filter(Boolean),
        facts: {
          site_name: name,
          facility: clean(r.FacilityName),
          permit_no: no,
          cost_usd: cost,
          sqft: /new/i.test(workType ?? '') && sqft >= 20_000 ? sqft : null,
          mw: mw && mw >= 1 && mw <= 5000 ? mw : null,
          mw_basis: mw ? 'stated in the registration' : null,
          work_type: workType ?? null,
          work_start: day(r.EstimatedStartDate),
          work_end: day(r.EstimatedEndDate),
          status: status ?? null,
          scope: scope?.slice(0, 300) ?? null,
        },
      }),
    );
  }
  await saveGeocodeCache();
  log(`${found.size} registrations found, ${rows.length} at ${shortUsd(MIN_COST)} or more since ${SINCE.slice(0, 4)}; ${detailed} read in full, ${placed} placed by street address`);
  return { signals };
}
