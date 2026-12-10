import { useMemo } from 'react';
import { useStore } from '../lib/store';
import type { DStage } from '../lib/types';
import { STAGE_COLOR, STAGE_LABEL, STAGE_ORDER } from '../lib/util';

const FLAGS: { id: string; label: string; hint: string }[] = [
  { id: 'new7', label: 'New this week', hint: 'A source published something in the last 7 days' },
  { id: 'unann', label: 'No press matched', hint: 'Official filing found, no press coverage matched' },
  { id: 'nodesign', label: 'No design firm named', hint: 'The design team is not on public record yet' },
  { id: 'design', label: 'Design firm named', hint: 'A design or engineering firm appears on a filing' },
  { id: 'partner', label: 'Cadence customer or partner', hint: 'An organisation with a public, direct Cadence tie is named on the site' },
  { id: 'eco', label: 'NVIDIA ecosystem (indirect)', hint: 'No direct Cadence tie, but an organisation on the site sits in the same NVIDIA ecosystem as Cadence' },
  { id: 'ai', label: 'AI / high density', hint: 'AI or high-density signals' },
  { id: 'ground', label: 'Ground change seen', hint: 'Satellite change score of 50 or more: the site looks cleared or built on compared with three years ago' },
  { id: 'risk', label: 'Risk flagged', hint: 'Opposition, moratorium, denial or pause in recent coverage' },
];

const MW_STEPS = [0, 10, 50, 100, 250, 500, 1000];

export function Filters({ layout }: { layout: 'rail' | 'bar' }) {
  const s = useStore();
  const f = s.filters;
  const states = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of s.sites) if (x.st && x.ds !== 'live') m.set(x.st, (m.get(x.st) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [s.sites]);
  const owners = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of s.sites) if (x.owner && x.ds !== 'live') m.set(x.owner, (m.get(x.owner) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80);
  }, [s.sites]);
  const stageCount = useMemo(() => {
    const m: Record<string, number> = {};
    for (const x of s.sites) m[x.ds] = (m[x.ds] ?? 0) + 1;
    return m;
  }, [s.sites]);

  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const active = f.q || f.st.length || f.stages.length || f.mwMin || f.owner || f.flags.length || f.until;

  return (
    <div className={`filters ${layout}`}>
      <div className="f-group grow">
        <label className="f-label" htmlFor="q">Search</label>
        <input id="q" className="input" type="search" placeholder="Site, owner, county, firm…" value={f.q} onChange={(e) => s.setFilters({ q: e.target.value })} />
      </div>

      <div className="f-group">
        <div className="f-label">Stage</div>
        <div className="stage-toggles">
          {STAGE_ORDER.map((st: DStage) => (
            <button key={st} className={f.stages.includes(st) ? 'pill on' : 'pill'} onClick={() => s.setFilters({ stages: toggle(f.stages, st) })} title={s.meta?.stages.find((d) => d.id === st)?.desc}>
              <i style={{ background: STAGE_COLOR[st] }} />
              {STAGE_LABEL[st]}
              <span className="count">{stageCount[st] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="f-row">
        <div className="f-group">
          <label className="f-label" htmlFor="st">State</label>
          <select id="st" className="input" value={f.st[0] ?? ''} onChange={(e) => s.setFilters({ st: e.target.value ? [e.target.value] : [] })}>
            <option value="">All states</option>
            {states.map(([st, n]) => (
              <option key={st} value={st}>
                {s.meta?.states[st] ?? st} ({n})
              </option>
            ))}
          </select>
        </div>
        <div className="f-group">
          <label className="f-label" htmlFor="mw">Size</label>
          <select id="mw" className="input" value={f.mwMin} onChange={(e) => s.setFilters({ mwMin: Number(e.target.value) })}>
            {MW_STEPS.map((v) => (
              <option key={v} value={v}>
                {v === 0 ? 'Any size' : `${v >= 1000 ? v / 1000 + ' GW' : v + ' MW'} or more`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="f-group">
        <label className="f-label" htmlFor="owner">Owner</label>
        <select id="owner" className="input" value={f.owner} onChange={(e) => s.setFilters({ owner: e.target.value })}>
          <option value="">All owners</option>
          {owners.map(([o, n]) => (
            <option key={o} value={o}>
              {o} ({n})
            </option>
          ))}
        </select>
      </div>

      <div className="f-group">
        <div className="f-label">Show only</div>
        <div className="flag-toggles">
          {FLAGS.map((fl) => (
            <button key={fl.id} className={f.flags.includes(fl.id) ? 'pill on' : 'pill'} title={fl.hint} onClick={() => s.setFilters({ flags: toggle(f.flags, fl.id) })}>
              {fl.label}
            </button>
          ))}
        </div>
      </div>

      {active ? (
        <button className="btn ghost reset" onClick={s.resetFilters}>
          Clear filters
        </button>
      ) : null}
    </div>
  );
}
