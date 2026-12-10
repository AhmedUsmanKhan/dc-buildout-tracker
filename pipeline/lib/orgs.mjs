// Organisation resolution: raw names on filings → one canonical organisation.
// The alias table is data/curated/orgs.yaml (every row carries its public source).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { CURATED } from './paths.mjs';
import { slug, titleCase } from './util.mjs';

const SUFFIX = /\b(L\.?L\.?C\.?|L\.?P\.?|L\.?L\.?P\.?|INC(ORPORATED)?|CORP(ORATION)?|CO(MPANY)?|LTD|LIMITED|PLC|N\.?A\.?|THE|USA|U\.S\.)\b/g;

export function normName(s) {
  return String(s ?? '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[.,'"()]/g, ' ')
    .replace(SUFFIX, ' ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words too generic to match on their own.
const GENERIC = new Set(['DATA', 'DIGITAL', 'CLOUD', 'PRIME', 'STREAM', 'SWITCH', 'STACK', 'ALIGNED', 'COMPASS', 'PAGE', 'TURNER', 'HOLDER', 'GOOGLE', 'META', 'APPLE', 'ORACLE', 'EDGED', 'TRACT', 'LAMBDA', 'GALAXY', 'CIPHER', 'IREN', 'ARUP', 'TRANE', 'EATON', 'YATES', 'KIEWIT', 'CARRIER', 'SABEY', 'NOVVA', 'YONDR']);

export class OrgBook {
  constructor(rows) {
    this.byId = new Map();
    this.exact = new Map();
    this.contains = []; // [normAlias, id]
    for (const r of rows) {
      if (!r?.id || !r?.name) continue;
      const org = {
        id: r.id,
        name: r.name,
        type: r.type ?? 'unknown',
        parent: r.parent ?? null,
        hq_state: r.hq_state ?? null,
        cadence_tie: r.cadence_tie && r.cadence_tie !== 'none' ? r.cadence_tie : null,
        cadence_tie_source: r.cadence_tie_source ?? null,
        source_url: r.source_url ?? null,
        note: r.note ?? null,
      };
      this.byId.set(org.id, org);
      const aliases = new Set([r.name, ...(r.aliases ?? [])].map(normName).filter(Boolean));
      for (const a of aliases) {
        if (!this.exact.has(a)) this.exact.set(a, org.id);
        const words = a.split(' ');
        const strong = words.length >= 2 ? a.length >= 9 : a.length >= 7 && !GENERIC.has(a);
        if (strong) this.contains.push([a, org.id]);
      }
    }
    this.contains.sort((a, b) => b[0].length - a[0].length);
    this.cache = new Map();
    // for scanning headlines: every alias as written, longest first. Short or generic names must match case exactly.
    this.scan = [];
    for (const r of rows) {
      if (!r?.id || !r?.name) continue;
      for (const a of [r.name, ...(r.aliases ?? [])]) {
        const t = String(a).trim();
        if (t.length < 3) continue;
        const generic = !/\s/.test(t) && (t.length < 7 || GENERIC.has(t.toUpperCase()));
        this.scan.push({ generic, re: new RegExp(`(?<![A-Za-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, generic ? '' : 'i'), id: r.id, len: t.length });
      }
    }
    this.scan.sort((a, b) => b.len - a.len);
  }

  /** Known organisations named in free text (a headline). Returns resolved, de-duplicated orgs. */
  mentions(text) {
    const out = new Map();
    let rest = String(text ?? '');
    for (const { re, id } of this.scan) {
      if (!re.test(rest)) continue;
      rest = rest.replace(re, ' ');
      const org = this.byId.get(id);
      const top = org.parent && this.byId.get(org.parent) ? this.byId.get(org.parent) : org;
      if (!out.has(top.id)) out.set(top.id, { id: top.id, name: top.name, type: top.type });
    }
    return [...out.values()];
  }

  /**
   * Operators named in a project title on a filing ("Microsoft PHX 15 Data Center"). Only data center operators
   * are returned. A short or common-word name (Switch, Apple, Meta) counts only when it opens the title and is
   * followed by something that reads as a facility, so "Data Center Switch Station" and "Apple Valley" do not match.
   */
  titleOperators(title) {
    const text = String(title ?? '');
    const out = new Map();
    let rest = text;
    for (const { re, id, generic } of this.scan) {
      const org = this.byId.get(id);
      const top = org.parent && this.byId.get(org.parent) ? this.byId.get(org.parent) : org;
      const operator = ['hyperscaler', 'colo_developer', 'neocloud'].includes(top.type);
      // a company with a direct Cadence tie that is not an operator (NVIDIA, HPE) counts only when the title opens with its name
      const tied = !!top.cadence_tie && !['competitor', 'dsx_ecosystem'].includes(top.cadence_tie);
      if (!operator && !tied) continue;
      const m = re.exec(rest);
      if (!m) continue;
      const opens = rest.slice(0, m.index).trim() === '';
      if (!operator && !opens) continue;
      if (generic) {
        const after = rest.slice(m.index + m[0].length);
        const next = (after.match(/^\s*([A-Za-z]+)/) ?? [])[1] ?? '';
        const place = /^(station|gear|yard|room|valley|creek|grove|hill|hills|park|ridge|springs|blossom|street|road|avenue|ave|way|rd|st|blvd|lane|county|city|mountain|river|lake|point|farm|farms|school|church|storage|self)$/i.test(next);
        const facility = /data\s?cent|datacent|campus|\bDC\b|\bNAP\b|hyperscale|\bAI\b|[A-Za-z]{2,5}\s?-?\d/i.test(text);
        if (!opens || place || !facility) continue;
      }
      rest = rest.replace(re, ' ');
      if (!out.has(top.id)) out.set(top.id, { id: top.id, name: top.name, type: top.type });
    }
    return [...out.values()];
  }

  /** @returns {{id:string, name:string, type:string, known:boolean, matched_alias?:string}} */
  resolve(raw) {
    const n = normName(raw);
    if (!n) return null;
    if (this.cache.has(n)) return this.cache.get(n);
    let id = this.exact.get(n);
    let alias = n;
    if (!id) {
      const padded = ` ${n} `;
      for (const [a, oid] of this.contains) {
        if (padded.includes(` ${a} `)) {
          id = oid;
          alias = a;
          break;
        }
      }
    }
    let out;
    if (id) {
      let org = this.byId.get(id);
      // roll shell entities up to the parent for display, keep the child for provenance
      const top = org.parent && this.byId.get(org.parent) ? this.byId.get(org.parent) : org;
      out = { id: top.id, name: top.name, type: top.type, known: true, via: org.id !== top.id ? org.name : null, matched_alias: alias };
    } else {
      out = { id: 'x-' + slug(n), name: prettyName(raw), type: 'unknown', known: false, via: null };
    }
    this.cache.set(n, out);
    return out;
  }

  get(id) {
    return this.byId.get(id) ?? null;
  }
}

function prettyName(raw) {
  const s = String(raw).replace(/\s+/g, ' ').trim();
  return s === s.toUpperCase() ? titleCase(s) : s;
}

export async function loadOrgBook() {
  let rows = [];
  try {
    const doc = YAML.parse(await readFile(path.join(CURATED, 'orgs.yaml'), 'utf8'));
    rows = Array.isArray(doc) ? doc : (doc?.orgs ?? doc?.organizations ?? []);
  } catch (e) {
    console.warn('orgs.yaml not loaded:', e.message);
  }
  try {
    const extra = YAML.parse(await readFile(path.join(CURATED, 'orgs_extra.yaml'), 'utf8'));
    if (Array.isArray(extra)) rows = rows.concat(extra);
  } catch { /* optional */ }
  return new OrgBook(rows);
}

/** Which display role an org should take on a site, given its book type and the role the filing gave it. */
export function displayRole(filingRole, orgType) {
  const byType = {
    architect: 'architect',
    mep_engineer: 'mep_engineer',
    civil_engineer: 'civil_engineer',
    general_contractor: 'contractor',
    subcontractor: 'subcontractor',
    cooling_oem: 'cooling_oem',
    power_oem: 'power_oem',
    utility: 'utility',
  };
  if (byType[orgType]) return byType[orgType];
  if (['hyperscaler', 'colo_developer', 'neocloud'].includes(orgType)) {
    return filingRole === 'tenant' ? 'tenant' : filingRole === 'developer' ? 'developer' : 'owner';
  }
  if (filingRole === 'operator' || filingRole === 'sponsor') return 'owner';
  return filingRole;
}
