import { useState, type ReactNode } from 'react';
import { useStore } from '../lib/store';
import type { Site } from '../lib/types';
import { MW_METHOD, fmtDate, fmtMW, leadText } from '../lib/util';
import { StageChip } from './bits';

const ROWS: [string, (x: Site) => ReactNode][] = [
  ['Location', (x) => [x.city, x.county ? `${x.county} County` : null, x.st].filter(Boolean).join(', ') || '—'],
  ['Stage', (x) => <StageChip ds={x.ds} inferred={x.inferred} />],
  ['Size', (x) => (x.mw === null ? 'Not on record' : `${fmtMW(x.mw)}${x.mwm === 'gensets' || x.mwm === 'sqft' ? ' (estimated)' : ''}`)],
  ['How the size is known', (x) => (x.mwm ? MW_METHOD[x.mwm] ?? x.mwm : '—')],
  ['Owner', (x) => x.owner ?? 'Not named'],
  ['Tenant', (x) => x.tenant ?? '—'],
  ['Design team', (x) => (x.design.length ? x.design.join(', ') : 'Not on record')],
  ['Contractor', (x) => (x.gc.length ? x.gc.join(', ') : 'Not on record')],
  ['Cadence tie', (x) => (x.partner.length ? `${x.partner.join(', ')}${x.tk === 'indirect' ? ' (indirect, NVIDIA ecosystem)' : ''}` : 'None on record')],
  ['First signal', (x) => fmtDate(x.first)],
  ['First official filing', (x) => fmtDate(x.first_off)],
  ['First press coverage', (x) => (x.announce ? fmtDate(x.announce) : x.unann ? 'None matched yet' : '—')],
  ['Lead time', (x) => (x.lead ? leadText(x.lead) : '—')],
  ['Last signal', (x) => fmtDate(x.last)],
  ['Evidence', (x) => `${x.nsig} record${x.nsig === 1 ? '' : 's'} from ${x.nsrc} source${x.nsrc === 1 ? '' : 's'}`],
  ['Confidence', (x) => x.conf],
  ['Ground change (satellite)', (x) => (x.sat === undefined || x.sat === null ? 'Not scored' : `${x.sat} of 100`)],
  ['Fit score', (x) => <b>{x.score}</b>],
  ['Suggested move', (x) => x.play],
];

/** A tray of up to three chosen sites, and a side-by-side table. */
export function CompareTray() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  const picked = s.compare.map((id) => s.byId.get(id)).filter((x): x is Site => !!x);
  if (!picked.length) return null;
  return (
    <>
      <div className="cmp-tray" role="region" aria-label="Sites chosen for comparison">
        <span className="muted small">Compare</span>
        {picked.map((x) => (
          <span key={x.id} className="cmp-chip">
            {x.name}
            <button onClick={() => s.toggleCompare(x.id)} aria-label={`Remove ${x.name}`}>
              ×
            </button>
          </span>
        ))}
        <button className="btn primary" disabled={picked.length < 2} onClick={() => setOpen(true)} title={picked.length < 2 ? 'Pick at least two sites' : undefined}>
          Compare {picked.length}
        </button>
        <button className="linkish small" onClick={s.clearCompare}>
          Clear
        </button>
      </div>
      {open && picked.length >= 2 && (
        <div className="cmp-back" onClick={() => setOpen(false)}>
          <div className="cmp-modal" role="dialog" aria-label="Site comparison" onClick={(e) => e.stopPropagation()}>
            <div className="card-head">
              <h2>Side by side</h2>
              <button className="btn" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className="table-wrap">
              <table className="grid cmp">
                <thead>
                  <tr>
                    <th></th>
                    {picked.map((x) => (
                      <th key={x.id}>
                        <button className="linkish" onClick={() => { setOpen(false); s.openSite(x.id); }}>
                          {x.name}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(([label, get]) => (
                    <tr key={label} className="static">
                      <td className="muted">{label}</td>
                      {picked.map((x) => (
                        <td key={x.id}>{get(x)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="note">Click a site name to open its source documents.</p>
          </div>
        </div>
      )}
    </>
  );
}
