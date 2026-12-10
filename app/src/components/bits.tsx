import { useState, type ReactNode } from 'react';
import type { DStage, Site } from '../lib/types';
import { MW_METHOD, STAGE_COLOR, STAGE_LABEL, copyText, fmtMW } from '../lib/util';

export function StageChip({ ds, inferred }: { ds: DStage; inferred?: boolean }) {
  return (
    <span className="chip stage" title={inferred ? 'Assumed live: the last filing is old enough that the site is treated as built.' : undefined}>
      <i style={{ background: STAGE_COLOR[ds] }} />
      {STAGE_LABEL[ds]}
      {inferred ? ' (assumed)' : ''}
    </span>
  );
}

/** MW with its method made visible: stated values are plain, estimates carry an "est." tag. */
export function MW({ site }: { site: Pick<Site, 'mw' | 'mwm'> }) {
  if (site.mw === null) return <span className="muted">—</span>;
  const est = site.mwm === 'gensets' || site.mwm === 'sqft';
  return (
    <span className="mw" title={site.mwm ? MW_METHOD[site.mwm] : undefined}>
      {fmtMW(site.mw)}
      {est && <span className="est">est.</span>}
    </span>
  );
}

export function Flag({ kind, children, title }: { kind: 'new' | 'ahead' | 'tie' | 'ai' | 'risk' | 'plain'; children: ReactNode; title?: string }) {
  return (
    <span className={`flag ${kind}`} title={title}>
      {children}
    </span>
  );
}

export function SiteFlags({ site }: { site: Site }) {
  return (
    <>
      {site.new7 && <Flag kind="new" title="A source published something about this site in the last 7 days">New this week</Flag>}
      {site.unann && <Flag kind="ahead" title="There is an official filing, and our news sources have not matched any press coverage yet">No press matched</Flag>}
      {site.partner.length > 0 && <Flag kind="tie" title={site.partner.join(', ')}>{site.tk === 'indirect' ? 'NVIDIA ecosystem' : 'Cadence tie'}</Flag>}
      {site.ai && <Flag kind="ai" title="AI or high-density signals in the filings or coverage">AI / high density</Flag>}
      {site.exp && <Flag kind="plain" title="An existing campus with new filings">Expansion</Flag>}
      {site.risk && <Flag kind="risk" title="Recent coverage mentions opposition, a moratorium, a denial or a pause">⚠ Risk</Flag>}
    </>
  );
}

export function CopyButton({ text, label = 'Copy', className = 'btn' }: { text: string | (() => string); label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={className}
      onClick={async () => {
        const ok = await copyText(typeof text === 'function' ? text() : text);
        if (ok) {
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        }
      }}
    >
      {done ? 'Copied ✓' : label}
    </button>
  );
}

export function Src({ url, children }: { url: string | null | undefined; children?: ReactNode }) {
  if (!url) return null;
  return (
    <a className="src" href={url} target="_blank" rel="noreferrer noopener" title="Open the source document">
      {children ?? 'source'} ↗
    </a>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
