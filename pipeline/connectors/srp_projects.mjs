// Salt River Project (the public power utility for much of metro Phoenix) keeps a page for each grid
// project it builds. Some say outright that the new substation or 230 kV line is for a data center,
// and a few name the customer. Only pages whose own text says "data center" are kept.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { DC_RE, clean, num } from '../lib/util.mjs';

const INDEX = 'https://www.srpnet.com/grid-water-management/grid-management/improvement-projects';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
// SRP's service area: town → county is plain geography, listed here so it is inspectable.
const TOWNS = { Mesa: 'Maricopa', Gilbert: 'Maricopa', Chandler: 'Maricopa', Tempe: 'Maricopa', Phoenix: 'Maricopa', Scottsdale: 'Maricopa', Glendale: 'Maricopa', Peoria: 'Maricopa', Avondale: 'Maricopa', Goodyear: 'Maricopa', Buckeye: 'Maricopa', 'Queen Creek': 'Maricopa', 'Apache Junction': 'Pinal', Coolidge: 'Pinal', Florence: 'Pinal', 'Casa Grande': 'Pinal', Eloy: 'Pinal' };
// Capitalised words that sit next to "data center" in these pages but are not the customer.
const NOT_ORG = /^(SRP|Arizona|Mesa|The|This|A|An|East|Phoenix|New|Its|Their|Commercial|Customer)$/i;

export const meta = {
  id: 'srp_projects',
  name: 'SRP grid projects built for data centers',
  publisher: 'Salt River Project (SRP)',
  kind: "The utility's own web pages, one per grid project, read as plain text.",
  url: INDEX,
  cadence: 'weekly',
  geography: 'Metro Phoenix, Arizona (Maricopa and Pinal counties)',
  what: 'New substations and 230 kV lines the utility says it is building to serve a data center: town, street corner, site acres, the customer when SRP names it, and the state siting decision.',
  license: 'SRP public website; attribute SRP. No open licence.',
  registry: ['srp_improvement_projects'],
};

const text = (html) =>
  (/<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? html)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;|&#39;|&rsquo;|’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const iso = (mon, day, year) => {
  const m = MONTHS.findIndex((x) => x.startsWith(mon.toLowerCase().slice(0, 3)));
  return m < 0 ? null : `${year}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

export async function run({ log }) {
  const index = await get(INDEX, { ttlHours: 20, timeoutMs: 60000 });
  const slugs = [...new Set([...index.matchAll(/improvement-projects\/([a-z0-9-]+)/g)].map((m) => m[1]))].filter((s) => !/-(faq|cec-filings?|schedule|public-process|meeting-schedule)$/.test(s));
  if (!slugs.length) throw new Error('no project links found on the SRP index page');
  const today = new Date().toISOString().slice(0, 10);
  const signals = [];
  let read = 0;
  let failed = 0;
  for (const slug of slugs) {
    const url = `${INDEX}/${slug}`;
    let html;
    try {
      html = await get(url, { ttlHours: 24 * 6, timeoutMs: 30000, retries: 1 });
    } catch {
      failed++;
      continue;
    }
    read++;
    const t = text(html);
    if (!DC_RE.test(t)) continue;
    const name = clean((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? slug).replace(/<[^>]+>/g, ''));
    // the sentences that say what the project is for
    const sentences = t.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((s) => DC_RE.test(s) && s.length < 400);
    // page headings carry no full stop, so a "sentence" can start with menu words: keep only the part after the last heading
    const tidy = (s) => s.replace(/^.*\b(?:About the project|Construction information|Why is this project needed\?|On this page:.*?Public outreach)\s+/, '');
    const quote = /SRP (?:has )?received a request[^.]*data cent[^.]*\./i.exec(t)?.[0] ?? tidy(sentences.find((s) => /request|serve|provide energy|required to/i.test(s)) ?? sentences[0] ?? '') ?? null;
    if (!quote) continue;
    // customer, only when SRP names it: "a new data center for Meta", "Meta's Mesa Data Center"
    let customer = /data cent(?:er|re) for ([A-Z][A-Za-z0-9&.]+)/.exec(t)?.[1] ?? /\b([A-Z][A-Za-z0-9&.]+)'s (?:[A-Z][a-z]+ )?[Dd]ata [Cc]ent/.exec(t)?.[1] ?? null;
    if (customer && NOT_ORG.test(customer)) customer = null;
    const town = Object.keys(TOWNS).find((k) => new RegExp(`\\b(?:in|of)\\s+(?:east |west |north |south )?${k}\\b`, 'i').test(sentences.join(' '))) ?? Object.keys(TOWNS).find((k) => new RegExp(`\\b${k}, Arizona\\b`).test(t)) ?? null;
    if (!town) continue; // cannot place it
    // record date: the page's own "last updated" stamp, else the siting decision it reports, else the month it reports going into service
    const upd = new RegExp(`Page last updated on \\w+, (${MON})\\.? (\\d{1,2}), (20\\d\\d)`).exec(t);
    const dec = new RegExp(`On (${MON})\\.? (\\d{1,2}), (20\\d\\d), the (?:Arizona Corporation Commission|ACC)[^.]{0,80}approv`).exec(t);
    const svc = new RegExp(`(${MON})\\.? (20\\d\\d): In-service`, 'i').exec(t);
    const decided = dec ? iso(dec[1], dec[2], dec[3]) : null;
    let date = upd ? iso(upd[1], upd[2], upd[3]) : (decided ?? (svc ? iso(svc[1], 1, svc[2]) : null));
    if (date && date > today) date = null;
    const online = /\b(now online|built and in-service)\b/i.test(t) || (svc && iso(svc[1], 1, svc[2]) <= today);
    const corner = /(?:located )?(?:at|near) (the (?:north|south)(?:east|west) corner of [A-Z][a-z]+ and [A-Z][a-z]+ [Rr]oads|[A-Z][a-z]+ and [A-Z][a-z]+ [Rr]oads)/.exec(t)?.[1] ?? null;
    const acres = num(/(\d[\d,]*)-acre/.exec(t)?.[1]);
    const kv = [...t.matchAll(/(\d{2,3}) ?kV/g)].map((m) => +m[1]);
    signals.push(
      makeSignal('srp_projects', slug, {
        type: 'large_load',
        date,
        title: `SRP ${name}: new ${kv.length ? `${Math.max(...kv)} kV ` : ''}grid connection for ${customer ? `${customer}'s data center` : 'a data center customer'} in ${town}, Arizona`,
        url,
        city: town,
        county: TOWNS[town],
        state: 'AZ',
        orgs: [customer && { name: customer, role: 'owner' }, { name: 'Salt River Project', role: 'utility' }].filter(Boolean),
        method: 'extracted',
        facts: {
          site_name: customer ? null : name,
          grid_project: name,
          utility: 'Salt River Project',
          acres,
          cross_streets: corner,
          status: /\b(now online|built and in-service)\b/i.test(t) ? 'grid connection in service' : online ? `in service per the page's timeline (${svc[1]} ${svc[2]})` : decided ? 'siting certificate approved' : null,
          date_note: !upd && !decided && svc ? 'month only: the page gives the in-service month, not a day' : null,
          siting_approved: decided,
          end_use: 'data center',
          quote: quote.slice(0, 320),
          grid_only: customer ? undefined : true, // customer not named: shown as power demand, not as a site
        },
      }),
    );
  }
  log(`${signals.length} data-center grid projects from ${read} project pages (${failed} pages did not load)`);
  return { signals, note: `${signals.length} project pages say they serve a data center; ${read - signals.length} other grid projects skipped` };
}
