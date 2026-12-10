// State utility-commission case lists that name a data center or its operator in the case title.
// Nevada: the utility asks the commission to approve each large-load service agreement and names the
// customer; data center operators also file for permits to build their own substations and lines.
// Wisconsin: water and power utilities ask for authority to build the mains and lines that serve a
// named data center site. Both are official, dated, and earlier than any building permit.
import { get } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { loadOrgBook } from '../lib/orgs.mjs';
import { clean, DC_RE } from '../lib/util.mjs';

const SRC = 'state_utility_dockets';
const NV_LIST = 'https://pucweb1.state.nv.us/puc2/Dktinfo.aspx?Util=All';
const WI_SEARCH = 'https://apps.psc.wi.gov/APPS/dockets/default.aspx';
const SINCE = '2019-01-01';
const DC_TYPES = new Set(['hyperscaler', 'colo_developer', 'neocloud']);

const decode = (s) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
const tableRows = (html) => (html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []).map((tr) => [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]));
const iso = (mdy) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(mdy);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
};
const counties = (text) => {
  const m = /\bin ([A-Z][A-Za-z ,]+?) Count(?:y|ies),\s*(?:Nevada|Wisconsin)/.exec(text) ?? /,\s*([A-Z][a-z]+(?: [A-Z][a-z]+)?) County,\s*(?:Nevada|Wisconsin)/.exec(text);
  if (!m) return [];
  return m[1].split(/,\s*(?:and\s+)?|\s+and\s+/).map((c) => clean(c.replace(/^.*\b(?:land|located) in\s+/i, ''))).filter((c) => c && /^[A-Z][a-z]+(?: [A-Z][a-z]+)?$/.test(c));
};

// ---- Nevada ---------------------------------------------------------------------------------
const NV_UTILITY = /(Sierra Pacific Power Company|Nevada Power Company)(?: d\/b\/a NV Energy)?/;

async function nevada(book) {
  const html = await get(NV_LIST, { ttlHours: 20, timeoutMs: 120000, validate: (t) => /GridView1/.test(t) });
  const out = [];
  /** A company that the tracker's organisation table lists as a data center owner or operator. */
  const dcOperator = (name) => book.mentions(name).find((o) => DC_TYPES.has(o.type)) ?? null;
  for (const td of tableRows(html)) {
    if (td.length !== 4) continue;
    const docket = decode(td[1]);
    const date = iso(decode(td[2]));
    const text = decode(td[3]);
    if (!/^\d{2}-\d{4,5}$/.test(docket) || !date || date < SINCE) continue;

    // 1. Large-load service agreements: one signal per named customer that is a data center company.
    const lla = /^Application of (.+?) for approval of (?:a )?Large Load Electric Service Agreements? with (.+)$/i.exec(text);
    if (lla) {
      const utility = NV_UTILITY.exec(lla[1])?.[1] ?? null;
      for (const raw of lla[2].split(/\s+and\s+/)) {
        const customer = clean(raw.replace(/\.$/, '').replace(/\b(Inc|L\.P|Ltd|Corp)$/, '$1.'));
        // Warehouse and industrial owners sign these agreements too. A customer is kept only when its own name,
        // or the known operator it belongs to, says data center ("Vantage Data Centers NV11", "Amazon Data Services").
        const operator = customer ? dcOperator(customer) : null;
        if (!customer || !(DC_RE.test(customer) || /\bdata services\b/i.test(customer) || (operator && DC_RE.test(operator.name)))) continue;
        out.push(
          makeSignal(SRC, `nv|${docket}|${customer}`, {
            type: 'large_load',
            date,
            title: `${customer}: large-load electric service agreement with ${utility ?? 'NV Energy'} filed for approval, Nevada commission docket ${docket}`,
            url: NV_LIST,
            state: 'NV',
            orgs: [{ name: customer, role: 'owner' }, ...(utility ? [{ name: utility, role: 'utility' }] : [])],
            facts: { permit_no: `PUCN ${docket}`, status: 'agreement filed for approval', service_area: /Sierra Pacific/.test(utility ?? '') ? 'northern Nevada' : /Nevada Power/.test(utility ?? '') ? 'southern Nevada' : null, quote: text.slice(0, 320) },
          }),
        );
      }
      continue;
    }

    // 2. Permits to build substations and lines, filed by a data center operator or naming a data center.
    const uepa = /^(?:Amended |Joint )?(Application|Notice) (?:of|by) (.+?), under the provisions of the Utility Environmental Protection Act,/i.exec(text);
    if (uepa) {
      const parties = uepa[2].split(/\s+and\s+/).map(clean);
      const operators = parties.filter((p) => !NV_UTILITY.test(p) && dcOperator(p));
      if (!operators.length && !DC_RE.test(text)) continue;
      const applicants = operators.length ? operators : parties.filter((p) => !NV_UTILITY.test(p)).slice(0, 1);
      const what = clean(/(?:for a permit to construct|for approval to construct)\s+(.+?)(?:\s+consisting of|\s+to be located|\s+located|\.$)/i.exec(text)?.[1]);
      const where = counties(text);
      const siteName = clean(/\b(?:the )?([A-Z][A-Za-z0-9 ]+? Data Center)\b/.exec(text)?.[1]) ?? clean(/\b([A-Z]{3}\d{2})\b/.exec(text)?.[1]);
      out.push(
        makeSignal(SRC, `nv|${docket}`, {
          type: 'utility_filing',
          date,
          title: `${applicants.join(' and ')}: ${uepa[1].toLowerCase() === 'notice' ? 'notice of a federal application' : 'permit application'} to build ${what ?? 'power facilities'}${where.length ? ` in ${where.join(', ')} County` : ''}, Nevada commission docket ${docket}`,
          url: NV_LIST,
          county: where.length === 1 ? where[0] : null,
          state: 'NV',
          orgs: [...applicants.map((name) => ({ name, role: 'applicant' })), ...parties.filter((p) => NV_UTILITY.test(p)).map((p) => ({ name: NV_UTILITY.exec(p)[1], role: 'utility' }))],
          facts: { site_name: siteName, permit_no: `PUCN ${docket}`, status: 'filed', power_path: what, quote: text.slice(0, 320) },
        }),
      );
    }
  }
  return out;
}

// ---- Wisconsin ------------------------------------------------------------------------------
async function wisconsin(book) {
  const form = await get(WI_SEARCH, { ttlHours: 20, timeoutMs: 60000, validate: (t) => /__VIEWSTATE/.test(t) });
  const hidden = {};
  for (const m of form.matchAll(/<input type="hidden" name="(__[A-Z]+)"[^>]*value="([^"]*)"/g)) hidden[m[1]] = m[2].replace(/&amp;/g, '&');
  const seen = new Map();
  for (const keyword of ['data center', 'datacenter']) {
    const body = new URLSearchParams({ ...hidden, txt_docket_title_txt: keyword, btn_search: 'Search' }).toString();
    const html = await get(WI_SEARCH, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, ttlHours: 20, timeoutMs: 60000, validate: (t) => /gv_data|No records|txt_docket_title_txt/.test(t) });
    for (const td of tableRows(html)) {
      if (td.length !== 4) continue;
      const link = /href="(content\/detail\.aspx\?[^"]+)"/.exec(td[0])?.[1]?.replace(/&amp;/g, '&');
      const docket = decode(td[0]);
      if (!link || !/^\d+-[A-Z]{1,3}-\d+$/.test(docket)) continue;
      seen.set(docket, { docket, url: `https://apps.psc.wi.gov/APPS/dockets/${link}`, date: iso(decode(td[1])), title: decode(td[2]), status: decode(td[3]) });
    }
  }
  const out = [];
  for (const r of seen.values()) {
    if (!r.date || r.date < SINCE || !DC_RE.test(r.title)) continue;
    const site = clean(/\bto Serve (?:the )?([A-Z][A-Za-z0-9]+(?: [A-Z][A-Za-z0-9]+){0,3} Data Center(?: (?!Site)[A-Z][a-z]+)?)/.exec(r.title)?.[1]) ?? clean(/\b([A-Z][A-Za-z0-9]+ Data Center)\b/.exec(r.title)?.[1]);
    const owners = book.mentions(site ?? r.title).filter((o) => DC_TYPES.has(o.type)).slice(0, 1);
    const utility = clean(/(?:Application of|Investigation into) (?:the )?(.+?),/.exec(r.title)?.[1]);
    const city = clean(/\bCity of ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/.exec(r.title)?.[1]);
    const where = counties(r.title);
    const investigation = /^Investigation/i.test(r.title);
    const scope = clean(/(?:for Authority to Construct|for the Unauthorized Construction of)\s+(.+?)\s+to Serve/i.exec(r.title)?.[1]);
    out.push(
      makeSignal(SRC, `wi|${r.docket}`, {
        type: 'utility_filing',
        date: r.date,
        title: `${site ?? 'Data center site'}: ${investigation ? 'commission investigation into utility construction' : 'utility application to build'}${scope ? ` (${scope.toLowerCase()})` : ''} to serve the site, Wisconsin commission docket ${r.docket} (${r.status.toLowerCase()})`,
        url: r.url,
        city,
        county: where[0] ?? null,
        state: 'WI',
        orgs: [...owners.map((o) => ({ name: o.name, role: 'owner' })), ...(utility ? [{ name: utility, role: 'utility' }] : [])],
        facts: { site_name: site, permit_no: `PSC ${r.docket}`, status: r.status, power_path: scope, quote: r.title.slice(0, 320) },
      }),
    );
  }
  return out;
}

export const meta = {
  id: SRC,
  name: 'Nevada and Wisconsin utility commission cases',
  publisher: 'Public Utilities Commission of Nevada; Public Service Commission of Wisconsin',
  kind: "Two state utility regulators' public case lists, read as web pages.",
  url: NV_LIST,
  cadence: 'daily',
  geography: 'NV, WI',
  what: 'Commission cases whose title names a data center or a data center operator: large-load power agreements with the customer named, permits for operator-built substations and power lines, and utility applications to build water or power lines to a named data center site, each with its filing date and county where stated.',
  license: 'Public case lists published by each commission. Only case titles are read; party contacts and attorneys are not collected, and complaints by private persons are ignored.',
  registry: ['nv_pucn_docket_list', 'wi_psc_docket_search'],
};

export async function run({ log }) {
  const book = await loadOrgBook();
  const feeds = { Nevada: () => nevada(book), Wisconsin: () => wisconsin(book) };
  const signals = [];
  const counts = {};
  const failed = [];
  for (const [name, fn] of Object.entries(feeds)) {
    try {
      const got = await fn();
      counts[name] = got.length;
      signals.push(...got);
    } catch (e) {
      failed.push(`${name} (${String(e.message).slice(0, 50)})`);
    }
  }
  log(`${JSON.stringify(counts)}${failed.length ? `; did not answer: ${failed.join('; ')}` : ''}`);
  if (!signals.length) throw new Error(`no commission list answered: ${failed.join('; ')}`);
  return { signals, note: failed.length ? `Lists that did not answer: ${failed.join('; ')}` : null };
}
