// Local and national news about data center projects, from the GDELT Project's open article index.
// GDELT searches roughly the last three months, so this feed is kept and added to on every run: over
// time it becomes the record of when each project first reached the press, and it drives the risk
// watch (opposition, moratoria, denials). Only the headline, link and date are stored.
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';
import { placeIn } from '../lib/places.mjs';
import { clean, DC_RE } from '../lib/util.mjs';

const API = 'https://api.gdeltproject.org/api/v2/doc/doc';
const QUERIES = [
  '"data center" (rezoning OR "site plan" OR "special use permit" OR annexation OR "tax abatement")',
  '"data center" (moratorium OR opposition OR lawsuit OR denied OR withdrawn OR "votes against")',
  '"data center" ("breaks ground" OR groundbreaking OR "under construction" OR "plans to build" OR announces)',
  '"data center" (megawatts OR gigawatt OR "power agreement" OR substation OR "large load")',
];

// A stored headline must be news about a particular project, not about data centers in general. State policy
// stories, studies, industry trend pieces and opinion all name a state and say "data center", and none of them
// tells a reader where something is being built. A headline is kept only on positive evidence:
//   1. "data center" is the thing itself, not a label on a general topic: "data center proposal", "data center
//      deal", "$50 billion data center", "Kraft Group data center could ..." (but not "data center tax breaks",
//      "data center debate", "data center boom"); or
//   2. it names a known data center company and something that company is doing; or
//   3. it reports a decision by a local body (a town, city or county that rejects, approves, pauses ...); or
//   4. it names a town or county and either of the above signs in a weaker form.
// Opinion pieces are never kept.
const OPINION = /^\s*(editorial|opinion|op-?ed|letters?|commentary|column|guest (column|essay|view\w*|opinion)|viewpoint|my turn|perspective)\b\s*[:|\u2013-]|[|:]\s*(opinion|editorial|commentary|letters? to the editor)\s*$/i;
const DC_ONE = 'data\\s?cent(?:er|re)';
const AFTER = '(?:plans?|proposals?|projects?|campus(?:es)?|complex|park|deal|lease|site|application|permit|rezoning|developer|hearing|vote|land|being|eyed|planned|proposed|coming|slated|in|near|at|on|for|could|would|will|may|is|was|gets?|wins?|faces?|met|draws?|approved|denied|rejected|delayed|paused|withdrawn|cancel\\w+|breaks?|opens?)';
// "data center" as the head of the phrase: followed by a project word, a verb or the end of the headline
const HEAD = new RegExp(`\\b${DC_ONE}(?:\\s+${AFTER}\\b|\\s*[,.:;?!]|\\s*$)`, 'i');
// a sized project: "$50 billion data center", "300 MW data center", "1,700-acre data center"
const SIZED = new RegExp(`(?:\\$\\s?[\\d.,]+\\s?(?:billion|million|[BM])\\b|\\b[\\d.,]+[\\s-]?(?:MW|GW|megawatts?|gigawatts?|acres?))[\\s-]+(?:AI\\s+|hyperscale\\s+)?${DC_ONE}\\b(?!s)`, 'i');
const ACTION = /\b(plans?|planned|proposes?|proposed|proposal|projects?|to build|builds?|building|breaks? ground|groundbreaking|campus|buys?|bought|acquires?|purchases?|approv\w+|rezon\w+|annex\w+|permits?|lease|deal|land|paid|pays|expan\w+|paus\w+|cancel\w+|withdr\w+|den(y|ies|ied)|reject\w+|delay\w+|shutdowns?|lawsuit|sues?|site|acres?|megawatts?|gigawatts?|\d\s?(MW|GW))\b/i;
const LOCAL_BODY = /\b(town|city|county|township|village|borough|council|commissioners?|supervisors|planning (board|commission)|zoning board)\b/i;
const DECISION = /\b(reject\w*|approv\w+|den(y|ies|ied)|vot(e|es|ed|ing)|paus\w+|delay\w*|tabl(e|es|ed)|rezon\w+|annex\w+|halt\w*|block\w*)\b/i;
const DC_ORG_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);

/**
 * Is this headline news about a particular US data center project? Pure, so stored records can be re-checked.
 * @param {string} title  the headline, without the outlet name
 * @param {{city?:string, county?:string}|null} where  the place read from the headline
 * @param {{type?:string}[]} orgs  known organisations named in the headline
 */
export function isProjectHeadline(title, where, orgs = []) {
  const t = String(title ?? '').replace(/\s[|\u2013-]\s[^|\u2013-]{3,50}$/, '');
  if (!t || OPINION.test(String(title ?? '')) || OPINION.test(t)) return false;
  if (HEAD.test(t) || SIZED.test(t)) return true;
  if (orgs.some((o) => DC_ORG_TYPES.has(o.type)) && ACTION.test(t)) return true;
  if (LOCAL_BODY.test(t) && DECISION.test(t)) return true;
  if ((where?.city || where?.county) && (ACTION.test(t) || DECISION.test(t))) return true;
  return false;
}

export const meta = {
  id: 'gdelt_news',
  name: 'Local news about data center projects (GDELT)',
  publisher: 'The GDELT Project',
  kind: 'Global news index run by a research project, searched through its free API.',
  url: 'https://www.gdeltproject.org/',
  cadence: 'daily',
  geography: 'United States',
  what: 'Headlines from US local and national outlets about data center rezonings, permits, opposition and announcements. Used for first-press dates and the risk watch.',
  license: 'GDELT data is free to use with attribution. Headline, link and date only; articles stay with their publishers.',
  registry: ['gdelt_doc_api'],
  accumulate: true,
  keepDays: 900,
  allowEmpty: true,
};

export async function run({ log }) {
  const book = await loadOrgBook();
  const seen = new Set();
  const signals = [];
  const failed = [];
  let general = 0;
  for (const q of QUERIES) {
    let j;
    try {
      j = await getJson(`${API}?query=${encodeURIComponent(`${q} sourcecountry:US sourcelang:english`)}&mode=ArtList&format=json&maxrecords=250&timespan=14d&sort=DateDesc`, {
        ttlHours: 12,
        timeoutMs: 60000,
        retries: 1,
        gapMs: 6500, // GDELT asks for no more than one request every five seconds
      });
    } catch {
      failed.push(q.slice(14, 44));
      continue;
    }
    for (const a of j.articles ?? []) {
      const title = clean(String(a.title ?? '').replace(/\s+([.,?!:;])/g, '$1').replace(/(\d), (\d{3})\b/g, '$1,$2'));
      if (!title || !a.url || !DC_RE.test(title)) continue;
      const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').slice(0, 70);
      if (seen.has(key)) continue; // wire stories are syndicated across dozens of local stations
      seen.add(key);
      const where = placeIn(title.replace(/\s[|\u2013-]\s[^|\u2013-]{3,50}$/, '')); // drop a trailing "| The Arkansas Democrat - Gazette"
      if (!where?.state) continue;
      const orgs = book.mentions(title).slice(0, 3);
      if (!isProjectHeadline(title, where, orgs)) {
        general++;
        continue;
      }
      const d = String(a.seendate ?? '');
      signals.push(
        makeSignal('gdelt_news', a.url, {
          type: 'news',
          date: d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null,
          title: `${title} (${clean(a.domain)})`,
          url: a.url,
          city: where.city ?? null,
          county: where.county ?? null,
          state: where.state,
          orgs: orgs.map((o) => ({ name: o.name, role: 'developer' })),
          method: 'extracted',
          facts: { outlet: clean(a.domain) },
        }),
      );
    }
  }
  log(`${signals.length} placed headlines this run; ${general} general, policy or opinion headlines left out${failed.length ? `; queries that did not answer: ${failed.length}` : ''}`);
  return { signals, note: failed.length ? `${failed.length} of ${QUERIES.length} GDELT queries did not answer` : null };
}
