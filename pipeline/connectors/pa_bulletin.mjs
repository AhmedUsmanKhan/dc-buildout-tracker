// Pennsylvania Bulletin, the state's weekly official gazette. Every Saturday the Department of
// Environmental Protection prints the permit applications it has received and the permits it has
// acted on: construction stormwater, air plan approvals for generators, stream and wetland crossings.
// Each entry names the applicant, the township and county, and describes the project in a sentence,
// so a data center campus shows up here by name before any building permit exists.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num, isoDate, DC_RE } from '../lib/util.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';

const SRC = 'pa_bulletin';
const BASE = 'https://www.pacodeandbulletin.gov/secure/pabulletin/data';
const ISSUES_BACK = 52; // one year of weekly issues
// The Bulletin abbreviates: "dev of a data ctr campus".
const DATA_CENTER = /\bdata\s*(?:cent(?:er|re)|ctr)s?\b|\bdatacent(?:er|re)s?\b/i;

const decode = (s) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&emsp;|&ensp;|&thinsp;|&nbsp;/g, ' ')
    .replace(/&mdash;|&ndash;/g, '-')
    .replace(/&amp;|&#38;/g, '&')
    .replace(/&#167;/g, '§')
    .replace(/&rsquo;|&lsquo;|&#39;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, ' ')
    .trim();

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function issueDate(html) {
  const m = /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/.exec(decode(html.slice(0, 6000)));
  return m ? `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

/**
 * Split one page of the notice into entries. The Bulletin prints an entry in one of three layouts:
 *   "<b>PAD390390</b>, Construction Stormwater, <b>Applicant LLC</b>, address. Project Site Name: ..."
 *   "<b>E0405226-004. Applicant LLC</b>, address, Township, <b>County</b>. Application received: ..."
 *   one field per line, starting "Applicant: <b>Applicant LLC</b>"
 * and, for general permits, as a table row. An entry runs until the next entry, office line or heading.
 * `state` carries the current heading across continuation pages.
 */
function entries(html, state) {
  const out = [];
  let cur = null;
  for (const m of html.matchAll(/<(p|h[1-6]|center|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase();
    const raw = m[2];
    const text = decode(raw.replace(/<\/t[dh]>/gi, ' | '));
    if (!text) continue;
    if (tag === 'tr') {
      out.push({ section: state.section, head: text, bolds: [], body: [], row: true });
      continue;
    }
    if (tag !== 'p' || /^\s*(?:&emsp;|\s)*<b>[^<]*<\/b>[\s.]*$/.test(raw)) {
      // a heading: "ACTIONS", "PLAN APPROVALS", "Applications Received Under the Dam Safety and Encroachments Act"
      if (/[A-Za-z]{4}/.test(text) && text.length < 400 && !/Pa\.B\.|webmaster|Continued/i.test(text)) state.section = text;
      if (/^(APPLICATIONS|ACTIONS|SPECIAL NOTICES)$/i.test(text)) state.division = text.toUpperCase();
      cur = null;
      continue;
    }
    if (/^\s*(?:&emsp;|\s)*<i>/.test(raw)) {
      cur = null; // office or staff line: ends the entry and is not kept
      continue;
    }
    if (/^\s*(?:&emsp;|\s)*(?:<b>|Applicant:\s*<b>)/.test(raw)) {
      cur = { section: state.section, division: state.division, head: text, bolds: [...raw.matchAll(/<b>([\s\S]*?)<\/b>/g)].map((b) => decode(b[1])).filter(Boolean), body: [] };
      out.push(cur);
    } else if (cur) cur.body.push(text);
  }
  return out;
}

const field = (e, label) => {
  const re = new RegExp(`^${label}\\s*(?:\\([^)]*\\))?:\\s*(.+)$`, 'i');
  for (const t of e.body) {
    const m = re.exec(t);
    if (m) return clean(m[1]);
  }
  return null;
};

const PERMIT = /\b(PA[A-Z]\d{6,8}(?: ?A-?\d+)?|PA\d{7}|E\d{7}-\d{3}|\d{2}-\d{5}[A-Z]?|[A-Z]{2,4}\d{2}-?\d{4,8})\b/;
const unbreak = (t) => t.replace(/\b(Town|Depart|Bor|Common|Environ)-\s?(ship|ment|ough|wealth|mental)\b/g, '$1$2');

function place(text) {
  // every Pennsylvania county name is one word
  const county = /\b([A-Z][A-Za-z]+) County\b/.exec(text)?.[1] ?? null;
  const cityOf = /\bCity of ([A-Z][a-z]+(?: [A-Z][a-z]+)?)\b/.exec(text)?.[1];
  const muni = /\b((?:(?!The\b)[A-Z][a-z]+\.? ){1,3})(Township|Borough|City)\b/.exec(text);
  return { county, city: clean(cityOf) ?? (muni ? `${clean(muni[1])} ${muni[2]}` : null) };
}

function kindOf(e, r) {
  const all = r.all;
  const context = `${e.section} ${all.slice(0, 700)}`;
  const issued = r.rowAction ? /issued|approved/i.test(r.rowAction) : e.division === 'ACTIONS' || /\b(actions? taken|permits? issued|approvals? issued|final action)\b/i.test(e.section);
  if (/construction stormwater|stormwater associated with construction|earth disturbance|chapter 102|PAG-0?2\b/i.test(`${context} ${all.slice(0, 1200)}`)) return { type: 'stormwater', what: issued ? 'construction stormwater permit issued' : 'construction stormwater permit application', issued };
  if (/plan approval|air quality|operating permit|air pollution control act/i.test(context)) {
    // A plan approval is the permit to build. Operating permits and their renewals are for buildings already running
    // (an office tower with a server room renews one every five years), so they are not project evidence.
    if (!/plan approval/i.test(context) || /\brenewal of\b/i.test(all.slice(0, 900))) return null;
    return { type: issued ? 'air_permit' : 'air_permit_pending', what: issued ? 'air plan approval issued' : 'air plan approval application', issued };
  }
  if (/encroachment|water obstruction|dam safety|wetland/i.test(context)) return { type: 'env_review', what: issued ? 'stream and wetland encroachment permit issued' : 'stream and wetland encroachment permit application', issued };
  return { type: 'env_review', what: issued ? 'environmental permit issued' : 'environmental permit application', issued };
}

const ADDR = String.raw`(\d{2,5} (?:[A-Z][A-Za-z.]* ){1,4}(?:Avenue|Street|Road|Boulevard|Drive|Lane|Pike|Highway))\b`;
const SITE_STREET = [new RegExp(`\\blocated at ${ADDR}`), new RegExp(`\\bdata center[^.]{0,60}? at ${ADDR}`, 'i')];

/**
 * Emergency generators stated in a notice: "eighty-four (84) 2,750 kW critical emergency generators and two (2) 400 kW
 * auxiliary emergency generators" is 86 at 2,750 kW. Temporary construction generators and fire pumps are not counted.
 */
function generatorsIn(text) {
  const groups = [];
  for (const m of text.matchAll(/\(([\d,]{1,5})\),?\s+([^.;]{0,140}?\b(?:generators?(?: sets| engines)?|engines))\b/gi)) {
    const seg = m[2];
    if (!/emergency|backup|standby/i.test(seg) || /temporary|fire pump|\band\b|\(\d/i.test(seg)) continue;
    const after = text.slice(m.index, m.index + m[0].length + 90).split(/\.\s/)[0];
    groups.push({ n: num(m[1].replace(/,/g, '')), kw: num(/([\d,]{3,6})\s*(?:kW|kilowatts?)\b/i.exec(after)?.[1]?.replace(/,/g, '')) });
  }
  if (!groups.length) {
    const plain = /\b(\d{2,4})\s+(?:(?:diesel[- ]fired|emergency|critical|backup|standby)\s+){1,3}(?:generators|engines)\b/i.exec(text);
    return plain ? { generators: num(plain[1]), generatorKw: null } : { generators: null, generatorKw: null };
  }
  const biggest = groups.reduce((a, b) => (b.n > a.n ? b : a));
  return { generators: groups.reduce((t, g) => t + g.n, 0), generatorKw: biggest.kw };
}

/** Read one entry into the facts a signal needs, or null when it has no permit number or county. */
function read(e, book) {
  let head = unbreak(e.head);
  let body = e.body.map(unbreak);
  let rowAction = null;
  if (e.row) {
    // general-permit table: permit number | permit type | action | applicant and mailing address | municipality and county | district office
    const c = head.split('|').map((x) => x.trim());
    if (c.length < 5 || !PERMIT.test(c[0])) return null;
    rowAction = c[2];
    e = { ...e, bolds: [c[3].replace(/\s+\d{1,6}\s.*$/, '')] }; // the applicant's name stops where its street address starts
    head = `${c[0]}, ${c[1]}, ${c[4]}`; // the district office column (staff contact details) is dropped
    body = [];
  }
  const all = `${head} ${body.join(' ')}`;
  const permit = clean(field({ body }, 'Application Number') ?? PERMIT.exec(head)?.[1]);
  if (!permit) return null;
  let rawApplicant = /^Applicant:\s*(.+)$/i.exec(head)?.[1] ?? null;
  // otherwise the applicant is the bold text that is neither the permit number nor the county
  rawApplicant ??= e.bolds.map((b) => b.replace(/^PA-(?=\d)/, '').replace(PERMIT, '').replace(/^[\s.,:]+|[\s,:]+$/g, '')).find((b) => b.length > 2 && !/County$/.test(b) && !/^\d/.test(b)) ?? null;
  rawApplicant = clean(rawApplicant?.replace(/\.$/, '').replace(/\b(Inc|Co|Corp|L\.P)$/, '$1.'));
  // organisations only: a name that does not read as a company is kept only if it is a known data center operator
  const applicant = orgOnly(rawApplicant ?? '') ?? book.mentions(rawApplicant ?? '')[0]?.name ?? null;
  const siteName = clean(field({ body }, 'Project Site Name') ?? /Project Site Name:\s*(.+?)\.\s*(?:Project Site Address|$)/.exec(head)?.[1] ?? /\(([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){0,2} Data Center)\)/.exec(all)?.[1]);
  const siteAddr = clean(/Project Site Address:\s*(.+?)\.?$/.exec(head)?.[1]);
  // the place is the project's, never the applicant's mailing address: read it from the site address or the municipality field
  const { county, city } = place(field({ body }, 'Municipality\\/County') ?? siteAddr ?? head);
  if (!county) return null;
  let street = siteAddr ? clean(siteAddr.split(',')[0]) : null;
  if (street && !/\d|Road|Street|Boulevard|Avenue|Route|Drive|Highway|Lane|Pike/i.test(street)) street = null;
  for (const re of SITE_STREET) street ??= re.exec(all)?.[1] ?? null;
  const acres = num(/Total Earth Disturbance Area[^:]{0,12}:\s*([\d.,]+)\s*acres/i.exec(all)?.[1]?.replace(/,/g, '')) ?? num(/\b([\d,.]+)-acre data cent/i.exec(all)?.[1]?.replace(/,/g, ''));
  const { generators, generatorKw } = generatorsIn(all);
  const received = /Application received:\s*([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(all)?.[1] ?? null;
  const issuedOn = /\bIssued:\s*([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(all)?.[1] ?? null;
  let desc = field({ body }, 'Project Description') ?? clean(body.join(' ').split(/(?<!Pa\.)(?<=[.;])\s+(?=[A-Z(])/).find((t) => DATA_CENTER.test(t))) ?? clean(all.split(/(?<!Pa\.)(?<=[.;])\s+(?=[A-Z(])/).find((t) => DATA_CENTER.test(t) && !t.startsWith(permit)));
  if (desc && /@|\b\d{3}-\d{3}-\d{4}\b/.test(desc)) desc = null; // never keep a sentence that carries contact details
  return { permit, applicant, siteName, street, county, city, acres, generators, generatorKw, received, issuedOn, desc, all, rowAction, applicationType: field({ body }, 'Application Type') };
}

export const meta = {
  id: SRC,
  name: 'Pennsylvania Bulletin environmental permit notices',
  publisher: 'Commonwealth of Pennsylvania (Pennsylvania Bulletin, Department of Environmental Protection notices)',
  kind: "State government's weekly official gazette, read as web pages.",
  url: 'https://www.pacodeandbulletin.gov/',
  cadence: 'weekly',
  geography: 'PA',
  what: 'Permit applications and decisions printed by the Pennsylvania environmental agency whose project description says data center: the applicant, the project name, township and county, the kind of permit and the acres of ground to be disturbed.',
  license: 'Official publication of the Commonwealth; free to read. Agency staff names and telephone numbers in the notices are not collected.',
  registry: ['pa_bulletin_dep_notices'],
};

export async function run({ log }) {
  const book = await loadOrgBook();
  const now = new Date();
  const signals = [];
  const seen = new Set();
  let issuesRead = 0;
  let left = ISSUES_BACK;
  let newest = true;
  for (let year = now.getFullYear(); left > 0 && year >= now.getFullYear() - 1; year--) {
    const vol = year - 1970;
    // the newest issue number is not published anywhere simple, so count down from week 53 and skip what is not there yet
    let first = 53;
    if (year === now.getFullYear()) first = Math.min(53, Math.ceil((now - new Date(Date.UTC(year, 0, 1))) / (7 * 86400e3)) + 1);
    for (let n = first; n >= 1 && left > 0; n--) {
      const dir = `${BASE}/vol${vol}/${vol}-${n}`;
      let index;
      try {
        // an issue never changes once printed; only the newest weeks are re-checked
        index = await get(`${dir}/index.html`, { ttlHours: newest ? 20 : 24 * 300, timeoutMs: 60000, retries: 1, validate: (t) => /PENNSYLVANIA BULLETIN/i.test(t) });
      } catch {
        continue; // not published (yet)
      }
      newest = false;
      left--;
      const date = issueDate(index);
      const doc = /DEPARTMENT OF ENVIRONMENTAL PROTECTION[\s\S]*?HREF="(\d+\.html)">\s*Applications, actions/i.exec(index)?.[1];
      if (!doc || !date) continue;
      // the notice runs over several web pages ("Continued on next Web Page"): 1518.html, 1518a.html, 1518b.html
      const state = { section: '', division: 'APPLICATIONS' };
      let page = doc;
      let pagesRead = 0;
      while (page && pagesRead < 6) {
        let html;
        try {
          html = await get(`${dir}/${page}`, { ttlHours: 24 * 300, timeoutMs: 90000, retries: 1, validate: (t) => /Pa\.B\./.test(t) });
        } catch {
          break;
        }
        pagesRead++;
        const url = `${dir}/${page}`;
        for (const e of entries(html, state)) {
          const text = `${e.head} ${e.body.join(' ')}`;
          if (!DATA_CENTER.test(text) && !DC_RE.test(text)) continue;
          const r = read(e, book);
          if (!r) continue;
          const k = kindOf(e, r);
          if (!k) continue;
          const id = `${r.permit}|${k.issued ? 'issued' : 'application'}`;
          if (seen.has(id)) continue; // a notice that is reprinted is counted once
          seen.add(id);
          const name = r.siteName ?? (r.applicant ? `${r.applicant} data center project` : 'Data center project');
          const size = [r.acres && `${r.acres.toLocaleString('en-US')} acres`, r.generators && `${r.generators.toLocaleString('en-US')} emergency generators`].filter(Boolean).join(', ');
          signals.push(
            makeSignal(SRC, id, {
              type: k.type,
              // the day the agency received the application when the notice states it, otherwise the day the notice was printed
              date: isoDate(k.issued ? r.issuedOn : r.received) ?? date,
              title: `${name}: Pennsylvania ${k.what} ${r.permit}${r.applicant && r.siteName ? ` (${r.applicant})` : ''}${size ? `, ${size}` : ''}, ${r.city ? `${r.city}, ` : ''}${r.county} County`,
              url,
              address: r.street,
              city: r.city,
              county: r.county,
              state: 'PA',
              orgs: r.applicant ? [{ name: r.applicant, role: 'applicant' }] : [],
              method: 'extracted',
              facts: { site_name: r.siteName, permit_no: `PA DEP ${r.permit}`, acres: r.acres, generators: r.generators, generator_kw: r.generatorKw, status: k.issued ? 'issued' : 'application under review', application_received: isoDate(r.received), application_type: r.applicationType, published: date, bulletin_issue: `${vol} Pa.B. No. ${n}`, quote: r.desc?.slice(0, 320) },
            }),
          );
        }
        page = /Continued on next Web Page/i.test(html) ? `${doc.replace('.html', '')}${'abcdef'[pagesRead - 1]}.html` : null;
      }
      if (pagesRead) issuesRead++;
    }
  }
  log(`${issuesRead} weekly issues read, ${signals.length} data center notices`);
  if (!issuesRead) throw new Error('no Bulletin issue could be read');
  return { signals, note: null };
}
