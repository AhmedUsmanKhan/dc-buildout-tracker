import type { DStage, Filters, Site, Watch } from './types';

export const STAGE_ORDER: DStage[] = ['rumor', 'land', 'power', 'design', 'build', 'live'];

// One distinct hue per stage so the map key reads at a glance (checked for colour-blind separation). Live is neutral grey.
export const STAGE_COLOR: Record<DStage, string> = {
  rumor: '#8e6bd1', // violet
  land: '#12a594', // teal
  power: '#d9940a', // amber
  design: '#0c72c7', // blue
  build: '#d9480f', // orange-red
  live: '#9a9fa3',
};

export const STAGE_LABEL: Record<DStage, string> = {
  rumor: 'Rumor',
  land: 'Land & zoning',
  power: 'Power & permits',
  design: 'Design & site plan',
  build: 'Construction',
  live: 'Live',
};

export const DEFAULT_WEIGHTS: Record<string, number> = { stage: 30, size: 20, ai: 15, partner: 15, fresh: 10, open_door: 5, confidence: 5 };
export const WEIGHT_LABEL: Record<string, string> = {
  stage: 'Design window (stage)',
  size: 'Size (MW)',
  ai: 'AI / high-density load',
  partner: 'Cadence partner or customer on site',
  fresh: 'Recent activity',
  open_door: 'Design team not yet locked in',
  confidence: 'Data confidence',
};

export function fitScore(fit: Record<string, number>, w: Record<string, number>): number {
  let tot = 0;
  let sum = 0;
  for (const k of Object.keys(w)) {
    tot += w[k];
    sum += w[k] * (fit[k] ?? 0);
  }
  return tot ? Math.round((100 * sum) / tot) : 0;
}

export const EMPTY_FILTERS: Filters = { q: '', st: [], stages: [], mwMin: 0, owner: '', flags: [], until: null };

export function matches(s: Site, f: Filters): boolean {
  if (f.st.length && !(s.st && f.st.includes(s.st))) return false;
  if (f.stages.length && !f.stages.includes(s.ds)) return false;
  if (f.mwMin > 0 && !(s.mw !== null && s.mw >= f.mwMin)) return false;
  if (f.owner && s.owner !== f.owner) return false;
  if (f.until && s.first && s.first > f.until) return false;
  for (const fl of f.flags) {
    if (fl === 'new7' && !s.new7) return false;
    if (fl === 'new30' && !s.new30) return false;
    if (fl === 'unann' && !s.unann) return false;
    if (fl === 'ai' && !s.ai) return false;
    if (fl === 'partner' && s.tk !== 'direct') return false;
    if (fl === 'eco' && s.tk !== 'indirect') return false;
    if (fl === 'nodesign' && s.design.length) return false;
    if (fl === 'design' && !s.design.length) return false;
    if (fl === 'risk' && !s.risk) return false;
    if (fl === 'exp' && !s.exp) return false;
    if (fl === 'ground' && !((s.sat ?? 0) >= 50)) return false;
  }
  if (f.q) {
    const q = f.q.toLowerCase();
    const hay = `${s.name} ${s.owner ?? ''} ${s.tenant ?? ''} ${s.county ?? ''} ${s.city ?? ''} ${s.st ?? ''} ${s.design.join(' ')} ${s.gc.join(' ')}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export function watchMatches(w: Watch, s: Site): boolean {
  if (w.site) return s.id === w.site;
  if (w.st && s.st !== w.st) return false;
  if (w.county && (s.county ?? '').toLowerCase() !== w.county.toLowerCase()) return false;
  if (w.owner && s.owner !== w.owner) return false;
  if (w.stage && s.ds !== w.stage) return false;
  return true;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${day}, ${y}`;
}
export function fmtMonth(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m] = d.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
export function fmtMW(mw: number | null): string {
  if (mw === null || mw === undefined) return '—';
  if (mw >= 1000) return `${(mw / 1000).toFixed(mw >= 10000 ? 0 : 1)} GW`;
  return `${Math.round(mw).toLocaleString('en-US')} MW`;
}
export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return Math.round(n).toLocaleString('en-US');
}
export function compact(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const mins = Math.round((now - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
export function leadText(days: number | null): string {
  if (days === null || days === undefined) return '—';
  if (days >= 365) return `${(days / 365).toFixed(1)} years`;
  if (days >= 60) return `${Math.round(days / 30.4)} months`;
  return `${days} days`;
}

export const MW_METHOD: Record<string, string> = {
  stated: 'Stated in an official filing',
  announced: 'Announced by the developer or reported in the press',
  utility_request: 'From a utility or grid request',
  gensets: 'Estimated from generator permits',
  sqft: 'Estimated from building area',
};

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner / operator',
  developer: 'Developer',
  tenant: 'Tenant / end user',
  applicant: 'Applicant on filing',
  architect: 'Architect',
  mep_engineer: 'MEP engineer',
  civil_engineer: 'Civil engineer',
  engineer: 'Engineer',
  contractor: 'General contractor',
  subcontractor: 'Subcontractor',
  cooling_oem: 'Cooling equipment',
  power_oem: 'Power equipment',
  utility: 'Utility',
  agency: 'Agency',
  operator: 'Operator',
  sponsor: 'Sponsor',
};

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
