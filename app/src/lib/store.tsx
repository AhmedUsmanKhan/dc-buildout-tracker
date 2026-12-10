import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Change, Connector, Digest, FeedItem, Filters, Meta, OrgRow, RegistryRow, Site, SiteDetail, Story, Watch, PowerCounty } from './types';
import { DEFAULT_WEIGHTS, EMPTY_FILTERS, fitScore, matches } from './util';

const BASE = './data/';
const bust = () => `?t=${Math.floor(Date.now() / 60000)}`;
async function load<T>(file: string, fallback: T): Promise<T> {
  try {
    const r = await fetch(BASE + file + bust());
    if (!r.ok) return fallback;
    return (await r.json()) as T;
  } catch {
    return fallback;
  }
}

export type View = 'map' | 'tracker' | 'calls' | 'orgs' | 'digest' | 'sources';

interface Route {
  view: View;
  site: string | null;
  org: string | null;
  filters: Filters;
}

function parseHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const p = new URLSearchParams(qs ?? '');
  const view = (['map', 'tracker', 'calls', 'orgs', 'digest', 'sources'].includes(path) ? path : 'map') as View;
  const list = (k: string) => (p.get(k) ? p.get(k)!.split(',').filter(Boolean) : []);
  return {
    view,
    site: p.get('site'),
    org: p.get('org'),
    filters: {
      q: p.get('q') ?? '',
      st: list('st'),
      stages: list('stage') as Filters['stages'],
      mwMin: Number(p.get('mw') ?? 0) || 0,
      owner: p.get('owner') ?? '',
      flags: list('flag'),
      until: p.get('until'),
    },
  };
}

function toHash(r: Route): string {
  const p = new URLSearchParams();
  const f = r.filters;
  if (f.q) p.set('q', f.q);
  if (f.st.length) p.set('st', f.st.join(','));
  if (f.stages.length) p.set('stage', f.stages.join(','));
  if (f.mwMin) p.set('mw', String(f.mwMin));
  if (f.owner) p.set('owner', f.owner);
  if (f.flags.length) p.set('flag', f.flags.join(','));
  if (f.until) p.set('until', f.until);
  if (r.site) p.set('site', r.site);
  if (r.org && r.view === 'orgs') p.set('org', r.org);
  const qs = p.toString().replace(/%2C/g, ',');
  return `#/${r.view}${qs ? '?' + qs : ''}`;
}

interface Store {
  ready: boolean;
  error: string | null;
  meta: Meta | null;
  sites: Site[];
  byId: Map<string, Site>;
  visible: Site[]; // after filters
  feed: FeedItem[];
  digest: Digest | null;
  orgs: OrgRow[];
  connectors: Connector[];
  registry: RegistryRow[];
  stories: Story[];
  changes: Change[];
  power: PowerCounty[];
  powerByFips: Map<string, PowerCounty>;
  view: View;
  setView: (v: View) => void;
  filters: Filters;
  setFilters: (patch: Partial<Filters>) => void;
  resetFilters: () => void;
  siteId: string | null;
  openSite: (id: string | null) => void;
  orgId: string | null;
  openOrg: (id: string) => void;
  showOnMap: (f: string | Partial<Filters>) => void;
  compare: string[];
  toggleCompare: (id: string) => void;
  clearCompare: () => void;
  weights: Record<string, number>;
  setWeights: (w: Record<string, number>) => void;
  watches: Watch[];
  addWatch: (w: Omit<Watch, 'id' | 'created'>) => void;
  removeWatch: (id: string) => void;
  getDetail: (site: Site) => Promise<SiteDetail | null>;
  reload: () => Promise<void>;
  canRefresh: boolean;
}

const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('store missing');
  return s;
};

const LS = {
  get<T>(k: string, fb: T): T {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : fb;
    } catch {
      return fb;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch { /* private mode */ }
  },
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(parseHash);
  const [raw, setRaw] = useState<Omit<Site, 'score'>[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [digest, setDigest] = useState<Digest | null>(null);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [registry, setRegistry] = useState<RegistryRow[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [power, setPower] = useState<PowerCounty[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [weights, setWeightsState] = useState<Record<string, number>>(() => ({ ...DEFAULT_WEIGHTS, ...LS.get('signal.weights', {}) }));
  const [watches, setWatches] = useState<Watch[]>(() => LS.get('signal.watches', []));
  const [canRefresh, setCanRefresh] = useState(false);
  const [compare, setCompare] = useState<string[]>(() => LS.get('signal.compare', []));
  const detailCache = useRef(new Map<string, Promise<Record<string, SiteDetail>>>());

  const reload = useCallback(async () => {
    const [m, s] = await Promise.all([load<Meta | null>('meta.json', null), load<Omit<Site, 'score'>[]>('sites.json', [])]);
    if (!m) {
      setError('No data yet. Run “npm run refresh” to pull the sources.');
      setReady(true);
      return;
    }
    setError(null);
    setMeta(m);
    setRaw(s);
    setReady(true);
    detailCache.current.clear();
    const [f, d, o, src, st, ch, pw] = await Promise.all([
      load<FeedItem[]>('feed.json', []),
      load<Digest | null>('digest.json', null),
      load<OrgRow[]>('orgs.json', []),
      load<{ connectors: Connector[]; registry: RegistryRow[] }>('sources.json', { connectors: [], registry: [] }),
      load<Story[]>('stories.json', []),
      load<Change[]>('changes.json', []),
      load<PowerCounty[]>('power.json', []),
    ]);
    setPower(pw);
    setFeed(f);
    setDigest(d);
    setOrgs(o);
    setConnectors(src.connectors);
    setRegistry(src.registry);
    setStories(st);
    setChanges(ch);
  }, []);

  useEffect(() => {
    reload();
    fetch('/api/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setCanRefresh(!!j?.refresh))
      .catch(() => setCanRefresh(false));
  }, [reload]);

  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const push = useCallback((next: Route, replace = false) => {
    const h = toHash(next);
    if (h !== window.location.hash) {
      if (replace) history.replaceState(null, '', h);
      else history.pushState(null, '', h);
    }
    setRoute(next);
  }, []);

  const sites = useMemo<Site[]>(() => raw.map((s) => ({ ...s, score: fitScore(s.fit, weights) })), [raw, weights]);
  const byId = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const powerByFips = useMemo(() => new Map(power.map((p) => [p.fips, p])), [power]);
  const visible = useMemo(() => sites.filter((s) => matches(s, route.filters)), [sites, route.filters]);

  const getDetail = useCallback(async (site: Site) => {
    const st = site.st ?? 'US';
    if (!detailCache.current.has(st)) detailCache.current.set(st, load<Record<string, SiteDetail>>(`detail/${st}.json`, {}));
    const shard = await detailCache.current.get(st)!;
    return shard[site.id] ?? null;
  }, []);

  const value: Store = {
    ready,
    error,
    meta,
    sites,
    byId,
    visible,
    feed,
    digest,
    orgs,
    connectors,
    registry,
    stories,
    changes,
    power,
    powerByFips,
    view: route.view,
    setView: (v) => push({ ...route, view: v }),
    filters: route.filters,
    setFilters: (patch) => push({ ...route, filters: { ...route.filters, ...patch } }, true),
    resetFilters: () => push({ ...route, filters: EMPTY_FILTERS }, true),
    siteId: route.site,
    openSite: (id) => push({ ...route, site: id }),
    orgId: route.org,
    openOrg: (id) => push({ ...route, view: 'orgs', org: id, site: null }),
    showOnMap: (f) => push({ ...route, view: 'map', site: null, filters: { ...EMPTY_FILTERS, ...(typeof f === 'string' ? { q: f } : f) } }),
    compare,
    // at most three sites side by side; a fourth replaces the oldest
    toggleCompare: (id) => {
      const next = compare.includes(id) ? compare.filter((x) => x !== id) : [...compare, id].slice(-3);
      setCompare(next);
      LS.set('signal.compare', next);
    },
    clearCompare: () => {
      setCompare([]);
      LS.set('signal.compare', []);
    },
    weights,
    setWeights: (w) => {
      setWeightsState(w);
      LS.set('signal.weights', w);
    },
    watches,
    addWatch: (w) => {
      const next = [...watches, { ...w, id: Math.random().toString(36).slice(2, 9), created: new Date().toISOString().slice(0, 10) }];
      setWatches(next);
      LS.set('signal.watches', next);
    },
    removeWatch: (id) => {
      const next = watches.filter((w) => w.id !== id);
      setWatches(next);
      LS.set('signal.watches', next);
    },
    getDetail,
    reload,
    canRefresh,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
