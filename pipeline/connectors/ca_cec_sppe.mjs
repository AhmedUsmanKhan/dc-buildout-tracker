// California Energy Commission small power plant exemption cases. A data center whose backup
// generators add up to more than 50 megawatts has to ask the Commission for this exemption before
// the city can permit the building, so a new case number is a new large campus, filed a year or
// more before construction. Each case gives several dated steps: the application, the start of the
// environmental review, the draft and final review documents, and the Commission's order.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num } from '../lib/util.mjs';
import { geocode, saveGeocodeCache } from '../lib/geo.mjs';

const SRC = 'ca_cec_sppe';
const LOG = 'https://efiling.energy.ca.gov/Lists/DocketLog.aspx?docketnumber=';
const SITE = 'https://www.energy.ca.gov';
const FIRST_YEAR = 17; // the first data center case was 17-SPPE-01

const decode = (s) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/&eacute;/g, 'é')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, ' ')
    .trim();

/** The filing table of one case: [{tn, date, title, fromCec, url}], newest first as published. */
function filings(html) {
  const out = [];
  for (const tr of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const td = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (td.length !== 6 || !/^\s*\d+(-\d+)?\s*$/.test(td[0])) continue;
    out.push({
      tn: td[0].trim(),
      date: decode(td[1]),
      title: decode(/<strong>([\s\S]*?)<\/strong>/.exec(td[2])?.[1] ?? ''),
      // only whether the Commission itself filed the document is kept; submitter names are not stored
      fromCec: /energy commission|^\s*cec\b/i.test(decode(td[5])),
      url: /href="(https:\/\/efiling\.energy\.ca\.gov\/GetDocument\.aspx\?tn=\d+)/.exec(td[2])?.[1] ?? null,
    });
  }
  return out;
}

const ms = (d) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d);
  return m ? Date.UTC(+m[3], +m[1] - 1, +m[2]) : NaN;
};
const earliest = (rows) => rows.reduce((a, b) => (a && ms(a.date) <= ms(b.date) ? a : b), null);
const NOISE = /comment|errata|exhibit|excerpt|addendum|proposed (commission )?(adoption )?order|\[proposed\]|supersede|replaced|transcript|translation|version|aviso|thông|通知|schedul|response|resume|motion|status report/i;

// The steps of a case, each recognised from a document the Commission itself filed.
const STEPS = [
  { key: 'review_started', type: 'env_review', re: /notice of preparation/i, say: 'environmental review started (notice of preparation of an environmental impact report)' },
  { key: 'draft_review', type: 'env_review', re: /draft environmental impact report|initial study/i, not: /final|notice of availability|notice of preparation|revised/i, say: 'draft environmental review published' },
  { key: 'final_review', type: 'env_review', re: /final environmental impact report|final initial study/i, not: /certifying|peninsula/i, say: 'final environmental review published' },
  { key: 'exemption_granted', type: 'power_plant', re: /granting the small power ?plant exemption|commission adoption order|adoption order on committee proposed decision/i, say: 'small power plant exemption granted by the Commission' },
];

/** Project pages on the Commission's own site: owner, backup capacity, town, status and a description, keyed by case number. */
async function projectPages(log) {
  const byDocket = new Map();
  let list;
  try {
    list = await get(`${SITE}/proceedings/power-plant-listing`, { ttlHours: 24 * 3, timeoutMs: 60000 });
  } catch (e) {
    log(`project listing did not answer (${String(e.message).slice(0, 50)}); cases are kept without owner or place`);
    return byDocket;
  }
  const paths = [...new Set([...list.matchAll(/href="(\/powerplant\/backup-generating-system\/[^"]+)"/g)].map((m) => m[1]))];
  for (const p of paths.slice(0, 60)) {
    let html;
    try {
      html = await get(SITE + p, { ttlHours: 24 * 3, timeoutMs: 60000 });
    } catch {
      continue;
    }
    const f = {};
    for (const m of html.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)) f[decode(m[1])] = decode(m[2]);
    const docket = /\d{2}-SPPE-\d{2}/.exec(f['Docket Number'] ?? '')?.[0];
    if (!docket) continue;
    const desc = decode(/Project Description<\/div>\s*<div class="field__item">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '');
    byDocket.set(docket, { url: SITE + p, owner: f['Project Owner'], capacity: f['Capacity'], location: f['Location'], status: f['Project Status'], desc });
  }
  return byDocket;
}

function describe(page) {
  const d = page?.desc ?? '';
  const loc = (page?.location ?? '').replace(/,?\s*California$/i, '').replace(/José/g, 'Jose');
  const county = /([A-Z][a-z]+(?: [A-Z][a-z]+)?) County/.exec(loc)?.[1] ?? null;
  const city =
    clean(loc.replace(/,?\s*[A-Z][a-z]+(?: [A-Z][a-z]+)? County/, '')) ||
    // no Location field on the page: the description gives the town as "..., Santa Clara, California"
    clean(/(?:,|\bin)\s+(?:the City of\s+)?([A-Z][a-zé]+(?: [A-Z][a-zé]+)?),\s+California\b/.exec(d)?.[1]?.replace(/é/g, 'e')) ||
    null;
  const mw = num(/([\d.]+)\s*(?:MW|megawatt)/i.exec(page?.capacity ?? '')?.[1]);
  // "a total of forty (40) diesel fired generators", "would consist of 32 Tier 4 compliant diesel-fired backup generators"
  const g = /\((\d{1,3})\)\s+.{0,60}?\bgenerator|\b(?:consist of|includes?|total of)\s+(?:a total of\s+)?(\d{1,3})\s+.{0,60}?\bgenerator/i.exec(d);
  const generators = g ? num(g[1] ?? g[2]) : null;
  const street = /\b(\d{2,5}\s+(?:[NSEW]\.?\s+|North\s+|South\s+|East\s+|West\s+)?[A-Z][A-Za-z.-]+(?:\s+[A-Z][A-Za-z.-]+){0,3}\s+(?:Avenue|Ave|Street|St|Road|Rd|Drive|Dr|Boulevard|Blvd|Way|Parkway|Pkwy|Lane|Court|Place|Expressway|Highway)\b\.?)/.exec(d)?.[1] ?? null;
  return { city, county, mw, generators, street: clean(street)?.replace(/\.$/, '') ?? null };
}

export const meta = {
  id: SRC,
  name: 'California Energy Commission backup-generation cases',
  publisher: 'California Energy Commission (docket log and power plant project pages)',
  kind: "State siting agency's case files, read from its public docket log and project pages.",
  url: 'https://www.energy.ca.gov/proceedings/power-plant-listing',
  cadence: 'daily',
  geography: 'CA',
  what: 'Every data center that asked California for a small power plant exemption for its backup generators: the application date, each environmental review step, the exemption order, the owner, the town and street, the backup megawatts and the number of generators.',
  license: 'Public record published by the agency. Only documents the Commission itself filed are read for dates; names of people who submitted filings or comments are not collected.',
  registry: ['ca_cec_sppe_dockets'],
};

export async function run({ log }) {
  const pages = await projectPages(log);
  const thisYear = new Date().getFullYear() % 100;
  const signals = [];
  let cases = 0;
  let dropped = 0;
  for (let yy = FIRST_YEAR; yy <= thisYear; yy++) {
    let misses = 0;
    for (let n = 1; n <= 20 && misses < 2; n++) {
      const docket = `${yy}-SPPE-${String(n).padStart(2, '0')}`;
      // a closed year never gains a case number, so old years are re-read weekly and the current year daily
      const html = await get(LOG + docket, { ttlHours: yy === thisYear ? 20 : 24 * 7, timeoutMs: 60000, validate: (t) => /Project Title/i.test(t) });
      const name = clean(decode(/Project Title:([\s\S]*?)Generated On/.exec(html)?.[1] ?? '').replace(/\s*Small Power Plant Exemption$|\s+SPPE$/i, ''));
      const rows = filings(html);
      if (!name || /no project selected/i.test(name) || !rows.length) {
        misses++;
        continue;
      }
      misses = 0;
      const official = rows.filter((r) => r.fromCec);
      // a case that only ever received its opening memo, or that the Commission closed, is not a live project
      const terminated = official.some((r) => /order terminating proceeding/i.test(r.title));
      const application = earliest(rows.filter((r) => !r.fromCec && /application|sppe app/i.test(r.title)));
      if (terminated || !application) {
        dropped++;
        continue;
      }
      cases++;
      const page = pages.get(docket);
      const { city, county, mw, generators, street } = describe(page);
      const hit = street && city ? await geocode(`${street}, ${city}, CA`, 'CA') : null;
      const owner = clean(page?.owner?.replace(/\s*\([A-Z]+\)\s*$/, ''));
      const label = /data cent|campus/i.test(name) ? name : `${name} (data center backup generators)`;
      const base = {
        url: LOG + docket,
        lat: hit?.lat,
        lon: hit?.lon,
        loc: hit ? 'address' : null,
        address: street,
        city,
        county,
        state: 'CA',
        orgs: owner ? [{ name: owner, role: 'owner' }] : [],
        method: page ? 'extracted' : 'stated',
      };
      const facts = {
        site_name: name,
        permit_no: `CEC ${docket}`,
        mw,
        mw_basis: mw ? 'backup generation capacity stated by the Commission' : null,
        generators,
        project_page: page?.url ?? null,
        quote: page?.desc ? page.desc.slice(0, 320) : null,
      };
      const size = [mw && `${mw} MW of backup generation`, generators && `${generators} generators`].filter(Boolean).join(', ');
      signals.push(
        makeSignal(SRC, `${docket}|application`, {
          ...base,
          type: 'power_plant',
          date: application.date,
          title: `${label}: application to the California Energy Commission for a small power plant exemption, case ${docket}${size ? ` (${size})` : ''}`,
          facts: { ...facts, status: clean(page?.status) ?? 'application filed', filings: rows.length },
        }),
      );
      for (const step of STEPS) {
        const doc = earliest(official.filter((r) => step.re.test(r.title) && !NOISE.test(r.title) && !(step.not && step.not.test(r.title)) && ms(r.date) >= ms(application.date)));
        if (!doc) continue;
        signals.push(
          makeSignal(SRC, `${docket}|${step.key}`, {
            ...base,
            url: doc.url ?? base.url,
            type: step.type,
            date: doc.date,
            title: `${label}: ${step.say}, California Energy Commission case ${docket}`,
            facts: { ...facts, status: step.say.split(' (')[0], document_no: `TN ${doc.tn}`, docket_log: LOG + docket },
          }),
        );
      }
    }
  }
  if (!process.env.DC_NO_STORE_WRITE) await saveGeocodeCache();
  log(`${cases} cases, ${signals.length} dated steps; ${pages.size} with a project page; ${dropped} closed or empty cases left out`);
  if (!signals.length) throw new Error('no case could be read from the docket log');
  return { signals, note: null };
}
