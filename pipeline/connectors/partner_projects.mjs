// Where Cadence customers and partners are publicly building in the US. Researched and source-checked by
// hand (data/curated/partner_projects.yaml); every row links its public source.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { CURATED } from '../lib/paths.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { clean, num } from '../lib/util.mjs';

export const meta = {
  id: 'partner_projects',
  name: 'Cadence customer and partner projects (curated)',
  publisher: 'Compiled from company announcements and trade press',
  kind: 'Hand-curated list kept in this project. Each row links to a company announcement or trade article.',
  url: 'https://www.cadence.com/en_US/home/company/newsroom.html',
  cadence: 'curated',
  geography: 'United States',
  what: 'Public US build-outs by organisations with a documented Cadence tie (customers, equipment partners, NVIDIA DSX ecosystem). Each row cites its source.',
  license: 'Facts compiled from public pages; links go to the publisher.',
  registry: [],
};

function stageOf(status) {
  const t = String(status ?? '').toLowerCase();
  if (/^(operational|operating|opened|launched)|first (building|facility) (live|complete)/.test(t)) return /expanding|second facility|under construction/.test(t) ? 'S5' : 'S6';
  if (/under construction|phased delivery|ramping/.test(t)) return 'S5';
  if (/planned|land secured|state filings/.test(t)) return 'S1';
  if (/paused/.test(t)) return 'S0';
  return 'S0'; // announced
}

export async function run() {
  const doc = YAML.parse(await readFile(path.join(CURATED, 'partner_projects.yaml'), 'utf8'));
  const signals = [];
  for (const r of doc?.projects ?? []) {
    if (!r.state || !r.source_url) continue;
    // Partner equipment factories and test labs stay in the YAML as context. They are not data center sites, so they are not mapped.
    if (/\b(plant|manufactur\w*|switchgear|test labs?|warehousing|enclosure|transformer|containment facility)\b|(?<!\bAI )\bfactory\b/i.test(String(r.project))) continue;
    const mw = num(r.mw_stated);
    signals.push(
      makeSignal('partner_projects', `${r.org}|${r.project}`, {
        type: 'partner_project',
        stage: stageOf(r.status),
        date: r.date,
        title: `${r.org}: ${r.project} (${r.status})`,
        url: r.source_url,
        city: clean(String(r.city ?? '').replace(/\s*\(.*\)\s*/, '')),
        county: clean(r.county),
        state: r.state,
        orgs: [{ name: r.org, role: r.role ?? 'developer' }],
        method: 'extracted',
        facts: { site_name: `${r.org} ${String(r.project).replace(/\s*\(.*$/, '')}`.slice(0, 80), mw, mw_basis: mw ? 'company or press statement' : null, status: clean(r.status), cadence_tie: r.cadence_tie, quote: clean(r.note)?.slice(0, 300), sources: r.additional_sources?.slice(0, 5) ?? null },
      }),
    );
  }
  return { signals };
}
