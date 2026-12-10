// Trade-press headlines. Only the headline, link and date are kept (never article text). A headline is
// tied to a site when it names a known organisation and a place we can resolve. Used for the
// "first press we matched" date and for the risk watch.
import { XMLParser } from 'fast-xml-parser';
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';
import { placeIn } from '../lib/places.mjs';
import { DC_RE, clean, isoDate } from '../lib/util.mjs';

const FEEDS = [
  { id: 'dcd', name: 'DatacenterDynamics', url: 'https://www.datacenterdynamics.com/en/rss/', dc: true },
  { id: 'dcf', name: 'Data Center Frontier', url: 'https://www.datacenterfrontier.com/__rss/website-scheduled-content.xml?input=%7B%22sectionAlias%22%3A%22home%22%7D', dc: true },
  { id: 'dck', name: 'Data Center Knowledge', url: 'https://www.datacenterknowledge.com/rss.xml', dc: true },
  { id: 'dcpost', name: 'Data Center Post', url: 'https://datacenterpost.com/feed/', dc: true },
  { id: 'utilitydive', name: 'Utility Dive', url: 'https://www.utilitydive.com/feeds/news/', dc: false },
  { id: 'constructiondive', name: 'Construction Dive', url: 'https://www.constructiondive.com/feeds/news/', dc: false },
  { id: 'bisnow', name: 'Bisnow', url: 'https://www.bisnow.com/rss-feed/national', dc: false },
];

const PROJECT_RE = /\b(plans?|plots?|planned|proposes?|proposed|files?|filed|to build|breaks? ground|groundbreaking|campus|acquires?|buys?|bought|purchases?|approv\w+|rezon\w+|permits?|moratorium|opposition|lawsuit|expan\w+|pauses?|paused|cancel\w+|withdraw\w*|\d+(\.\d+)?\s?(MW|GW)|megawatts?|gigawatts?|acres?|site)\b/i;
export const meta = {
  id: 'trade_news',
  name: 'Trade-press headlines',
  publisher: 'DatacenterDynamics, Data Center Frontier, Data Center Knowledge, Data Center Post, Utility Dive, Construction Dive, Bisnow',
  kind: 'RSS feeds from seven trade publications. Headlines, dates and links only.',
  url: 'https://www.datacenterdynamics.com/en/news/',
  cadence: 'daily',
  geography: 'United States',
  what: 'Headlines, links and dates from the trade press. Shows when a project first reached the press, and flags opposition, moratoria and cancellations.',
  license: 'Publisher RSS feeds. Headline, link and date only; article text stays with the publisher.',
  registry: ['rss_datacenterdynamics', 'rss_data_center_frontier', 'rss_data_center_knowledge', 'rss_data_center_post', 'rss_utility_dive', 'rss_construction_dive', 'rss_bisnow_national'],
  accumulate: true,
  keepDays: 730,
  allowEmpty: true,
};

const text = (v) => (v && typeof v === 'object' ? (v['#text'] ?? '') : (v ?? ''));
const strip = (s) => String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

export async function run({ log }) {
  const book = await loadOrgBook();
  const xml = new XMLParser({ ignoreAttributes: false, processEntities: true, htmlEntities: true });
  const signals = [];
  const failed = [];
  for (const f of FEEDS) {
    let doc;
    try {
      doc = xml.parse(await get(f.url, { ttlHours: 6, timeoutMs: 30000, retries: 1 }));
    } catch {
      failed.push(f.name);
      continue;
    }
    const items = [doc?.rss?.channel?.item ?? doc?.feed?.entry ?? []].flat();
    for (const it of items) {
      const title = clean(strip(text(it.title)));
      const link = typeof it.link === 'string' ? it.link : (it.link?.['@_href'] ?? text(it.link) ?? text(it.guid));
      if (!title || !link) continue;
      const desc = strip(text(it.description ?? it.summary)).slice(0, 400);
      if (!f.dc && !DC_RE.test(`${title} ${desc}`)) continue;
      // Trade feeds are mostly product news and opinion. Keep headlines that describe a project or a decision about one.
      if (!PROJECT_RE.test(title)) continue;
      const where = placeIn(title) ?? placeIn(desc);
      if (!where?.state) continue; // not a US project story we can place
      const orgs = book.mentions(`${title}. ${desc}`).slice(0, 4);
      signals.push(
        makeSignal('trade_news', link, {
          type: 'news',
          date: isoDate(text(it.pubDate ?? it.published ?? it.updated)),
          title: `${title} (${f.name})`,
          url: link,
          city: where.city ?? null,
          county: where.county ?? null,
          state: where.state,
          orgs: orgs.map((o) => ({ name: o.name, role: 'developer' })),
          method: 'extracted',
          facts: { outlet: f.name },
        }),
      );
    }
  }
  log(`${signals.length} placed headlines${failed.length ? `; feeds that did not answer: ${failed.join(', ')}` : ''}`);
  return { signals, note: failed.length ? `Feeds that did not answer: ${failed.join(', ')}` : null };
}
