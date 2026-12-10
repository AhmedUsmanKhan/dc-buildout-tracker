export type DStage = 'rumor' | 'land' | 'power' | 'design' | 'build' | 'live';

export interface Site {
  id: string;
  name: string;
  lat: number;
  lon: number;
  loc: 'exact' | 'address' | 'city' | 'county';
  st: string | null;
  county: string | null;
  city: string | null;
  fips: string | null;
  stage: string;
  ds: DStage;
  inferred?: boolean;
  exp?: boolean;
  mw: number | null;
  mwm: 'stated' | 'announced' | 'utility_request' | 'gensets' | 'sqft' | null;
  mwc: 'high' | 'medium' | 'low' | null;
  owner: string | null;
  owner_id: string | null;
  owner_type: string | null;
  tenant: string | null;
  design: string[];
  gc: string[];
  first: string | null;
  first_off: string | null;
  announce: string | null;
  lead: number | null;
  unann?: boolean;
  last: string | null;
  nsig: number;
  nsrc: number;
  srcs: string[];
  conf: 'high' | 'medium' | 'low';
  ai?: boolean;
  partner: string[];
  /** how the Cadence tie arises: a named customer or partner (direct) or only a fellow NVIDIA-ecosystem member (indirect) */
  tk?: 'direct' | 'indirect';
  risk?: boolean;
  new7?: boolean;
  new30?: boolean;
  fit: Record<string, number>;
  play: string;
  sat?: number; // satellite ground-change score, 0–100
  score: number; // computed in the app from fit × weights
}

export interface SignalOrg {
  name: string;
  role: string;
}

export interface Signal {
  id: string;
  source: string;
  type: string;
  date: string | null;
  title: string;
  url: string | null;
  orgs: SignalOrg[];
  facts: Record<string, any>;
  method: string;
  curated?: boolean;
  seen?: string;
}

export interface SiteOrg {
  role: string;
  org: string;
  name: string;
  type: string;
  known: boolean;
  filed_as: string[];
  tie: string | null;
  tie_source: string | null;
  signals: string[];
  official: boolean;
}

export interface Prov {
  value: any;
  signal: string;
  method: string;
}

export interface SiteDetail {
  address: string | null;
  stage_basis: string | null;
  mw: { value: number; method: string; confidence: string; signal: string; note: string | null } | null;
  facts: Record<string, Prov>;
  first_signal: string | null;
  first_official_signal: string | null;
  announce_signal: string | null;
  orgs: SiteOrg[];
  action: { play: string; steps: string[]; usual: { org: string; name: string; role: string; n: number }[] };
  risk: string[];
  summary: { text: string; by: string; date: string } | null;
  sat: SatResult | null;
  signals: Signal[];
}

export interface SatResult {
  before: { date: string; item: string; ndvi: number | null; cloud?: number } | null;
  after: { date: string; item: string; ndvi: number | null; cloud?: number } | null;
  delta: number | null;
  bright?: number;
  texture?: number;
  score: number | null;
  label: string;
  checked: string;
}

export interface StageDef {
  id: DStage;
  code: string;
  label: string;
  desc: string;
}

export interface Meta {
  generated_at: string;
  today: string;
  counts: Record<string, number | null>;
  stages: StageDef[];
  types: Record<string, { label: string; stage: string | null; official: boolean }>;
  method: { resolve: Record<string, number>; enrich: any };
  states: Record<string, string>;
}

export interface FeedItem {
  id: string;
  date: string;
  type: string;
  source: string;
  title: string;
  url: string | null;
  site: string | null;
  site_name: string | null;
  st: string | null;
  county?: string;
  ds: DStage | null;
}

/** A grid request that does not name its customer, rolled up by county. */
export interface PowerItem {
  id: string;
  date: string | null;
  title: string;
  url: string | null;
  source: string;
  mw: number | null;
  name: string | null;
  utility: string | null;
  poi: string | null;
  status: string | null;
  in_service: string | null;
  end_use: string | null;
  ref: string | null;
  quote: string | null;
}
export interface PowerCounty {
  fips: string;
  st: string;
  county: string;
  lat: number;
  lon: number;
  mw: number;
  dc_mw: number;
  n: number;
  last: string | null;
  new30: number;
  items: PowerItem[];
}

export interface Brief {
  id: string;
  name: string;
  st: string | null;
  county: string | null;
  ds: DStage;
  mw: number | null;
  mwm: string | null;
  owner: string | null;
  first: string | null;
  last: string | null;
  score: number;
  play: string;
}

export interface Digest {
  week_ending: string;
  counts: Record<string, number>;
  new_sites: Brief[];
  active_sites: Brief[];
  top_calls: Brief[];
  risks: FeedItem[];
  by_type_7d: { type: string; label: string; n: number }[];
  stage_changes: { at: string; kind: string; site: string; name: string; st: string; from?: string; to?: string }[];
  hiring?: { id: string; employer: string | null; role: string | null; city: string | null; st: string | null; roles: number; examples: string | null; url: string | null; date: string | null }[];
}

export interface OrgRow {
  id: string;
  name: string;
  type: string;
  known: boolean;
  tie: string | null;
  roles: Record<string, number>;
  sites: number;
  pipeline_sites: number;
  pipeline_mw: number;
  states: Record<string, number>;
  top: [string, string, number, string][];
  /** every site the organisation is named on, with its role there */
  at?: [string, string][];
}

export interface Connector {
  id: string;
  name: string;
  publisher: string | null;
  url: string | null;
  cadence: string;
  geography: string;
  kind?: string | null;
  what: string | null;
  license: string | null;
  ok: boolean;
  last_run: string;
  last_ok?: string;
  signals: number;
  signals_in_build: number;
  ms: number;
  error: string | null;
  note: string | null;
}

export interface RegistryRow {
  id: string;
  name: string;
  publisher: string | null;
  category: string;
  state: string | null;
  url: string | null;
  access: string | null;
  auth: string | null;
  geography: string | null;
  cadence: string | null;
  signal: string | null;
  license: string | null;
  verified: boolean;
  note: string | null;
  tier: string | null;
  trust: string | null;
  novelty: string | null;
  file: string;
}

export interface Story {
  title: string;
  site: string | null;
  place: string;
  early: { date: string; label: string; url: string; source: string };
  public: { date: string; label: string; url: string; source: string };
  lead_days: number;
  takeaway: string;
  checked: string;
}

export interface Change {
  at: string;
  kind: 'new_site' | 'stage' | 'new_signal' | 'mw';
  site: string;
  name: string;
  st: string | null;
  from?: any;
  to?: any;
  n?: number;
}

export interface Filters {
  q: string;
  st: string[];
  stages: DStage[];
  mwMin: number;
  owner: string;
  flags: string[]; // new7 | unann | ai | partner | nodesign | design | risk | exp | ground
  until: string | null; // timeline cut-off on first-signal date
}

export interface Watch {
  id: string;
  label: string;
  st?: string;
  county?: string;
  owner?: string;
  stage?: DStage;
  site?: string;
  created: string;
}
