// American Electric Power publishes a web page for every transmission project it is planning or
// building, in eleven states. A few say in plain words that the new lines and substations are for a
// data center campus, and some name the customer ("Google's planned data center campus in Buffalo,
// West Virginia"). Only pages whose own project description says "data center" are kept.
// About 300 small pages are read, so they are cached for six days.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { DC_RE, clean, num, STATE_BY_NAME } from '../lib/util.mjs';

const BASE = 'https://www.aeptransmission.com';
const STATES = { ohio: 'OH', indiana: 'IN', michigan: 'MI', kentucky: 'KY', virginia: 'VA', westvirginia: 'WV', tennessee: 'TN', texas: 'TX', oklahoma: 'OK', arkansas: 'AR', louisiana: 'LA' };
// AEP operating companies as the pages name them.
const OPCOS = ['Appalachian Power', 'Kentucky Power', 'Indiana Michigan Power', 'Ohio Power Company', 'AEP Ohio', 'AEP Texas', 'Public Service Company of Oklahoma', 'Southwestern Electric Power Company', 'Kingsport Power'];
// The operating company for a state, used only when the project description does not name one (left out where AEP has two).
const BY_STATE = { OH: 'AEP Ohio', KY: 'Kentucky Power', WV: 'Appalachian Power', VA: 'Appalachian Power', IN: 'Indiana Michigan Power', MI: 'Indiana Michigan Power', OK: 'Public Service Company of Oklahoma' };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = 'January|February|March|April|May|June|July|August|September|October|November|December';
const STATE_NAMES = 'Ohio|Indiana|Michigan|Kentucky|Virginia|West Virginia|Tennessee|Texas|Oklahoma|Arkansas|Louisiana';
// Capitalised words that can sit in front of "data center" but are not the customer.
const NOT_ORG = /^(AEP|APCo|The|This|A|An|New|Its|Their|Ohio|Indiana|Michigan|Kentucky|Virginia|Tennessee|Texas|Oklahoma|Arkansas|Louisiana|Appalachian|Company|Customer|Planned|Proposed|Area|Region|County|Power)$/i;

export const meta = {
  id: 'aep_tx_projects',
  name: 'AEP transmission projects built for data centers',
  publisher: 'American Electric Power (AEP Transmission)',
  kind: "The utility's own web pages, one per transmission project, read as plain text.",
  url: `${BASE}/projects.php`,
  cadence: 'weekly',
  geography: 'AEP states: OH, IN, MI, KY, VA, WV, TN, TX, OK, AR, LA',
  what: 'New power lines and substations the utility says it is building to serve a data center campus: town or county, the customer when AEP names it, the state siting case and the construction schedule.',
  license: 'AEP public website; attribute AEP. No open licence.',
  registry: ['aep_transmission_project_pages'],
};

const text = (html) =>
  html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<\/(p|li|h\d|div)>/g, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&rsquo;|’/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*\.)+\s*\./g, '.')
    .replace(/([.:;,!?])\s*\./g, '$1')
    .trim();

/** The project description and the "Project Updates" block. The contact block lower down is never read. */
function sections(html) {
  const a = html.indexOf('id="pageContentMain"');
  const b = html.indexOf('id="projectUpdates"');
  if (a < 0) return null;
  const main = text('<' + html.slice(a, b > a ? b : a + 9000));
  let updates = '';
  if (b > 0) {
    const rest = html.slice(b);
    const end = rest.search(/<h2|id="timeline"|id="structures"/i);
    updates = text('<' + rest.slice(0, end > 0 ? end : 5000));
  }
  return { main: main.replace(/^[^>]*>\s*/, ''), updates: updates.replace(/^[^>]*>\s*/, '') };
}

const iso = (mon, day, year) => `${year}-${String(MONTHS.indexOf(mon.toLowerCase()) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

export async function run({ log }) {
  const today = new Date().toISOString().slice(0, 10);
  const pages = new Map(); // url → state
  for (const dir of Object.keys(STATES)) {
    let html;
    try {
      html = await get(`${BASE}/${dir}/`, { ttlHours: 20, timeoutMs: 30000, retries: 1, gapMs: 800 });
    } catch {
      continue;
    }
    for (const m of html.matchAll(/href="([^"#?]+\/)"/g)) {
      if (/^(\/|https?:|mailto:|tel:)/.test(m[1]) || m[1] === 'PROJECT/') continue;
      const u = new URL(m[1], `${BASE}/${dir}/`).href;
      const st = STATES[new URL(u).pathname.split('/')[1]?.toLowerCase()];
      if (st && !pages.has(u)) pages.set(u, st);
    }
  }
  if (!pages.size) throw new Error('no project links found on the AEP state pages');
  const signals = [];
  let read = 0;
  let unplaced = 0;
  for (const [url, st] of pages) {
    let html;
    try {
      html = await get(url, { ttlHours: 24 * 6, timeoutMs: 30000, retries: 0 });
    } catch {
      continue; // some listed pages have been taken down
    }
    read++;
    const sec = sections(html);
    if (!sec || !DC_RE.test(sec.main)) continue;
    const name = clean((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '')) ?? url.split('/').slice(-2)[0];
    const sentences = sec.main.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((s) => DC_RE.test(s) && s.length < 420);
    const quote = sentences[0];
    if (!quote || /@|\d{3}-\d{3}-\d{4}/.test(quote)) continue;
    const dcText = sentences.join(' ');
    // customer, only when AEP names it
    let customer = /\b([A-Z][A-Za-z0-9&.]+)'s (?:planned |proposed |new |future )?(?:[A-Z][a-z]+ )?data cent/.exec(dcText)?.[1] ?? /\b([A-Z][A-Za-z0-9&.]+) (?:needs|plans|is building|is developing|has announced)[^.]{0,80}data cent/.exec(dcText)?.[1] ?? null;
    if (customer && NOT_ORG.test(customer)) customer = null;
    // place: a town named with the data center, else the county or counties the project is in
    const townM = new RegExp(`data cent[^.]*?\\bin ([A-Z][a-z]+(?: [A-Z][a-z]+)?), (${STATE_NAMES})\\b`).exec(dcText);
    const town = townM && STATE_BY_NAME[townM[2].toLowerCase()] === st ? townM[1] : null;
    let counties = [];
    const one = /\b(?:in|of|across)\s+(?:(?:western|eastern|northern|southern|central)\s+)?([A-Z][a-z]+(?: [A-Z][a-z]+)?) County\b/.exec(sec.main);
    const many = /\b((?:[A-Z][a-z]+(?:, | and |, and ))+[A-Z][a-z]+) counties\b/.exec(sec.main);
    if (one) counties = [one[1]];
    else if (many) counties = many[1].split(/, and | and |, /).map((c) => c.trim()).filter(Boolean);
    if (!town && !counties.length) {
      unplaced++;
      continue;
    }
    // record date: the newest dated entry under "Project Updates"; a day when the entry gives one, else its month
    let date = null;
    let dateNote = null;
    const head = new RegExp(`\\b(${MON}) (20\\d\\d):`).exec(sec.updates);
    if (head) {
      const after = sec.updates.slice(head.index + head[0].length);
      const next = new RegExp(`\\b(?:${MON}) 20\\d\\d:`).exec(after);
      const entry = next ? after.slice(0, next.index) : after;
      const day = new RegExp(`\\bOn (${MON}) (\\d{1,2}), (20\\d\\d)`).exec(entry);
      if (day && iso(day[1], day[2], day[3]) <= today) date = iso(day[1], day[2], day[3]);
      else if (iso(head[1], 1, head[2]) <= today) {
        date = iso(head[1], 1, head[2]);
        dateNote = 'month only: the page dates its updates by month';
      }
    }
    if (!date) {
      const ann = new RegExp(`announced[^.]{0,80}? in (${MON}) (20\\d\\d)`).exec(sec.main);
      if (ann && iso(ann[1], 1, ann[2]) <= today) {
        date = iso(ann[1], 1, ann[2]);
        dateNote = 'month only: the page gives the month the project was announced';
      }
    }
    const caseNo = /Case No\.\s*([0-9]{2,4}-[0-9]{3,5}(?:-[A-Z]{2}-[A-Z]{3})?)/.exec(`${sec.updates} ${sec.main}`)?.[1] ?? null;
    const sched = /Construction (?:begins|is expected to begin|is scheduled to begin) in ([a-z]+ ?-?\d{4})(?: and (?:concludes|is expected to conclude|ends) (?:by|in) ([a-z-]+ ?-?\d{4}))?/i.exec(sec.main);
    const kv = [...sec.main.matchAll(/(\d{2,3})[- ]?(?:kV|kilovolt)/g)].map((m) => +m[1]);
    const mwM = /(\d[\d,]*(?:\.\d+)?)\s*(MW|megawatts?)\b/i.exec(dcText);
    const opco = OPCOS.find((o) => sec.main.includes(o)) ?? null;
    const utility = opco === 'Ohio Power Company' ? 'AEP Ohio' : (opco ?? BY_STATE[st] ?? 'American Electric Power');
    const where = town ? `${town}, ${st}` : `${counties[0]} County, ${st}`;
    signals.push(
      makeSignal('aep_tx_projects', url, {
        type: 'large_load',
        date,
        title: `AEP ${name}: new ${kv.length ? `${Math.max(...kv)} kV ` : ''}lines and substations for ${customer ? `${customer}'s data center campus` : 'a data center campus'} in ${where}`,
        url,
        city: town,
        county: town ? null : counties[0], // with a town, the county comes from the town itself
        state: st,
        orgs: [customer && { name: customer, role: 'owner' }, { name: utility, role: 'utility' }].filter(Boolean),
        method: 'extracted',
        facts: {
          mw: mwM ? num(mwM[1]) : null,
          mw_basis: mwM ? 'utility_request' : null,
          site_name: customer ? null : name,
          grid_project: name,
          utility,
          permit_no: caseNo ? `Case No. ${caseNo}` : null,
          counties: counties.length > 1 ? counties.join(', ') : null,
          schedule: sched ? `construction begins ${sched[1]}${sched[2] ? `, ends ${sched[2]}` : ''}` : null,
          date_note: dateNote,
          end_use: 'data center',
          quote: quote.slice(0, 320),
          grid_only: customer ? undefined : true, // customer not named: shown as power demand, not as a site
        },
      }),
    );
  }
  log(`${signals.length} data-center transmission projects from ${read} project pages (${unplaced} named a data center but no town or county)`);
  return { signals, note: `${signals.length} project pages say they serve a data center; ${read - signals.length} other transmission projects skipped` };
}
