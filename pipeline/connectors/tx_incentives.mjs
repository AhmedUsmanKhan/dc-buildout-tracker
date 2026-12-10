// Texas local incentive agreements (Chapter 380 / 381). Every city and county must report its economic
// development agreements to the Comptroller. The summaries tie a project code name to a real company,
// and often state acreage, megawatts and capital investment before any building permit exists.
import { get } from '../lib/http.mjs';
import { orgOnly } from '../lib/orgname.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { parseCsv } from '../lib/csv.mjs';
import { clean, num, titleCase } from '../lib/util.mjs';
import { isDC, day, usd, shortUsd } from '../lib/permits.mjs';

const CSV = 'https://assets.comptroller.texas.gov/open-data-files/ch380.csv';

export const meta = {
  id: 'tx_incentives',
  name: 'Texas local incentive agreements',
  publisher: 'Texas Comptroller of Public Accounts',
  kind: "State comptroller's downloadable database (CSV) of local agreements.",
  url: 'https://comptroller.texas.gov/economy/development/search-tools/ch380-381/',
  cadence: 'weekly',
  geography: 'Texas',
  what: 'City and county incentive agreements that mention a data center: the company, the local government, the effective date and a summary that often states megawatts, acreage and investment.',
  license: 'Texas public information. Officer and contact fields in the file are not collected.',
  registry: ['tx_comptroller_ch380_381'],
};

export async function run({ log }) {
  const rows = parseCsv(await get(CSV, { ttlHours: 24 * 5, timeoutMs: 180000 }));
  const signals = [];
  for (const r of rows) {
    const summary = clean(r['Summary of Agreement']) ?? '';
    const entity = clean(String(r['Entity Name'] ?? '').replace(/,?\s+an?\s+[A-Z][a-z]+\s+(limited liability company|corporation|limited partnership).*$/i, ''));
    if (!isDC(summary, entity, r['scope_note'])) continue;
    if (/terminated|expired/i.test(r['Agreement status'] ?? '')) continue;
    const govType = clean(r['Government Type']) ?? '';
    const gov = clean(r['Local Government Name']);
    const county = clean(r['County affected by agreement']);
    const mw = num(/([\d,.]+)\s?(?:MW|megawatts?)\b/i.exec(summary)?.[1]?.replace(/,/g, ''));
    const acres = num(/([\d,.]+)\s?acres?\b/i.exec(summary)?.[1]?.replace(/,/g, ''));
    const amount = usd(r.totl_agmt_am);
    // Some cities enter the developer's promised investment in the amount field (Hutto: $10,000,000,000).
    // When the summary names the same figure as an investment, it is labelled as a pledge, not as the incentive.
    const digits = amount ? String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : null;
    const pledged = amount && (new RegExp(`invest[^.]{0,120}\\$\\s?${digits}`, 'i').test(summary) || amount >= 1e9);
    const effective = day(r['Effective Date']);
    const posted = /^\d{4}-\d{2}-\d{2}/.test(r.lst_upd_ts ?? '') ? String(r.lst_upd_ts).slice(0, 10) : null;
    // The Comptroller often posts an agreement months after it takes effect. The record is dated by the
    // later of the two, so lead time is never measured from a day the record was not yet public.
    // (A few rows also carry the end of the term in the effective-date column; future dates are dropped.)
    const nowDay = new Date().toISOString().slice(0, 10);
    const known = [effective, posted].filter((d) => d && d <= nowDay).sort();
    const date = known.length ? known[known.length - 1] : null;
    // sometimes the city lists itself as the entity; that is not the developer
    const gated = orgOnly(entity);
    const named = gated && !new RegExp(`^(city|town|county) of\\s+${(gov ?? '').replace(/[^a-z ]/gi, '')}$`, 'i').test(gated) ? gated : null;
    signals.push(
      makeSignal('tx_incentives', r['Agreement Number'], {
        type: 'incentive',
        date,
        title: `${named ?? 'Data center project'}: incentive agreement with ${/county/i.test(govType) ? `${gov} County` : `the ${govType || 'local government'} of ${gov}`}, Texas${mw ? `, ${mw} MW named` : ''}${amount ? `, ${pledged ? 'investment pledged' : 'agreement value'} ${shortUsd(amount)}` : ''}`,
        url: 'https://comptroller.texas.gov/economy/development/search-tools/ch380-381/',
        city: /city|town|village/i.test(govType) ? titleCase(gov ?? '') : null,
        county: county ? titleCase(county) : null,
        state: 'TX',
        orgs: named ? [{ name: named, role: 'developer' }] : [],
        method: 'extracted',
        facts: {
          site_name: named,
          permit_no: `Ch. 380/381 agreement ${r['Agreement Number']}`,
          mw: mw && mw >= 1 && mw <= 10000 ? mw : null,
          mw_basis: mw ? 'named in the incentive agreement summary' : null,
          acres: acres && acres < 20000 ? acres : null,
          status: clean(r['Agreement status']),
          effective: effective && effective <= nowDay ? effective : null,
          posted,
          agreement_file: clean(r['File Name']),
          quote: summary.slice(0, 320),
        },
      }),
    );
  }
  log(`${rows.length.toLocaleString('en-US')} agreements read, ${signals.length} mention a data center`);
  return { signals };
}
