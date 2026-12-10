// Hiring as a location signal. Builders and operators post site jobs in the town where the work is,
// often before the project is public. Reads the public Greenhouse job-board API (no personal data).
import { getJson } from '../lib/http.mjs';
import { makeSignal } from '../lib/signal.mjs';
import { townsIn } from '../lib/places.mjs';
import { clean } from '../lib/util.mjs';

const BOARDS = [
  // hq: the employer's head office town. A role there is a site role only when it is hands-on or its title names the town.
  { token: 'holderconstruction', org: 'Holder Construction', role: 'contractor', all: true, hq: 'Atlanta, GA' },
  { token: 'coreweave', org: 'CoreWeave', role: 'operator', hq: 'Livingston, NJ' },
  { token: 'galaxydigitalservices', org: 'Galaxy Digital', role: 'operator', hq: 'New York, NY' },
  { token: 'tract', org: 'Tract', role: 'developer', hq: 'Denver, CO' },
  { token: 'yondrgroup', org: 'Yondr Group', role: 'operator' },
  { token: 'nebius', org: 'Nebius', role: 'operator' },
  { token: 'hut8', org: 'Hut 8', role: 'operator', hq: 'Miami, FL' },
];
const SITE_ROLE = /data\s?cent|construction|superintendent|\bsite (?!reliability)|critical|commission|facilit|technician|electrical|mechanical|\bMEP\b|operations|project (manager|engineer)|safety|quality|field|foreman|scheduler|estimator/i;
// Roles done from an office, or across a region, say nothing about where a site is. That covers corporate functions,
// the builder's own office work (pricing a job before it starts, 3-D modelling, design coordination), software
// "site reliability" roles, and regional or director posts that one employer lists in five towns at once.
const OFFICE_ROLE = /accounting|accountant|payroll|recruit|talent|marketing|legal|counsel|human resources|\bHR\b|financ|sales|software|product manager|designer|intern\b|internship|new graduate|account executive|field cto|solutions? (architect|engineer)|customer success|partner manager|business (development|operations|partner)|learning partner|people\b|\bPMO\b|preconstruction|\bVDC\b|\bBIM\b|virtual design|design coordinator|administrative (accounting )?assistant(?! field)|site reliability|security operations|supply chain|procurement|sourcing|manufacturing|support engineer|fleet reliability|\bregional\b|\bdirector(,| of\b| -)|^director\b|vice president|\bVP\b|head of|don't see/i;
const HANDS_ON = /hourly|laborer|carpenter|technician|superintendent|foreman|operator/i;
const stripCountry = (loc) => String(loc ?? '').replace(/,\s*(United States|USA|U\.S\.A?\.?)(?![A-Za-z])/gi, '').replace(/,\s*US(?![A-Za-z])/g, '');
const townKey = (p) => `${p.city.toLowerCase()}|${p.state}`;
// A location that is not one place.
const NOT_ONE_PLACE = /\b(remote|nationwide|various|multiple|travel required|anywhere)\b/i;

/**
 * The single US town a posting is for, or null. A posting listed for several towns, or as remote, is a corporate
 * or roaming role, so it is not evidence of a job site in any of them. Pure.
 * @returns {{city:string, state:string}|null}
 */
export function postingTown(location) {
  const loc = String(location ?? '');
  if (NOT_ONE_PLACE.test(loc)) return null;
  const towns = townsIn(stripCountry(loc).replace(/\bFt\.?\s/g, 'Fort '));
  // "Nueces County, TX" is a county, not a town; a county-wide posting is left out
  return towns.length === 1 && !/\bCounty$/i.test(towns[0].city) ? towns[0] : null;
}

/**
 * Does this posting point at a job site? `all` is set for builders, whose every non-office role is a site role.
 * `offices` holds the towns (lower case "town|ST") where the employer lists multi-town postings, which are its offices.
 * A role in an office town counts only when its title names that town ("Data Center Technician - Plano, TX"). Pure.
 * @returns {{city:string, state:string}|null} the town, or null when the posting is not a site signal
 */
export function siteJob(title, location, all = false, offices = new Set()) {
  const t = String(title ?? '');
  if (OFFICE_ROLE.test(t)) return null;
  if (!all && !SITE_ROLE.test(t)) return null;
  const town = postingTown(location);
  if (!town) return null;
  if (offices.has(townKey(town)) && !HANDS_ON.test(t) && !t.toLowerCase().includes(town.city.toLowerCase())) return null;
  return town;
}

/** Towns that appear in two or more of an employer's multi-town postings: its offices, not its sites. */
export function officeTowns(jobs) {
  const n = new Map();
  for (const job of jobs ?? []) {
    const towns = townsIn(stripCountry(job.location?.name));
    if (towns.length > 1) for (const p of towns) n.set(townKey(p), (n.get(townKey(p)) ?? 0) + 1);
  }
  return new Set([...n].filter(([, c]) => c >= 2).map(([k]) => k));
}

export const meta = {
  id: 'jobs_greenhouse',
  name: 'Site hiring by builders and operators',
  publisher: 'Company job boards (Greenhouse public API)',
  kind: 'Company careers pages, read through the public API of the job-board software they use.',
  url: 'https://developers.greenhouse.io/job-board.html',
  cadence: 'daily',
  geography: 'United States',
  what: 'Open site roles by town for data-center builders and operators. A cluster of construction roles in a small town is an early sign of a job site.',
  license: 'Public job-board endpoints; job facts with a link back to the posting. No personal data.',
  registry: ['jobs_greenhouse_holder_construction', 'jobs_greenhouse_coreweave', 'jobs_greenhouse_galaxy_digital', 'jobs_greenhouse_other_tokens'],
  allowEmpty: true,
};

export async function run({ log }) {
  const signals = [];
  const failed = [];
  let skipped = 0;
  for (const b of BOARDS) {
    let j;
    try {
      j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${b.token}/jobs`, { ttlHours: 20, timeoutMs: 45000, gapMs: 1500 });
    } catch (e) {
      failed.push(b.token);
      continue;
    }
    const groups = new Map();
    // Operators list corporate roles for several offices at once; builders do not, so their offices are not read this way.
    const offices = b.all ? new Set() : officeTowns(j.jobs);
    const hq = b.hq ? postingTown(b.hq) : null;
    if (hq) offices.add(townKey(hq));
    for (const job of j.jobs ?? []) {
      const title = clean(job.title) ?? '';
      const p = siteJob(title, job.location?.name, b.all, offices);
      if (!p) {
        skipped++;
        continue;
      }
      const k = townKey(p); // "LaGrange" and "Lagrange" are one town
      if (!groups.has(k)) groups.set(k, { ...p, titles: [], n: 0, last: null, url: job.absolute_url });
      const g = groups.get(k);
      g.n++;
      if (g.titles.length < 4 && !g.titles.includes(title)) g.titles.push(title);
      const d = String(job.updated_at ?? '').slice(0, 10);
      if (d && (!g.last || d > g.last)) g.last = d;
    }
    for (const g of groups.values()) {
      signals.push(
        makeSignal('jobs_greenhouse', `${b.token}|${g.city}|${g.state}`, {
          type: 'job_posting',
          date: g.last,
          title: `${b.org} has ${g.n} open site role${g.n === 1 ? '' : 's'} in ${g.city}, ${g.state}: ${g.titles.join('; ')}`,
          url: `https://job-boards.greenhouse.io/${b.token}`,
          city: g.city,
          state: g.state,
          orgs: [{ name: b.org, role: b.role }],
          facts: { roles: g.n, examples: g.titles.join('; '), employer: b.org, employer_role: b.role },
        }),
      );
    }
  }
  log(`${signals.length} employer-town groups; ${skipped} postings left out (office, regional, remote or multi-town roles)${failed.length ? `; boards that did not answer: ${failed.join(', ')}` : ''}`);
  return { signals, note: failed.length ? `Boards that did not answer: ${failed.join(', ')}` : null };
}
