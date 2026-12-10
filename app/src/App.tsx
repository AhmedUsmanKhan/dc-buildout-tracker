import { useStore, type View } from './lib/store';
import { ago } from './lib/util';
import { MapView } from './views/MapView';
import { TrackerView } from './views/TrackerView';
import { CallsView } from './views/CallsView';
import { DigestView } from './views/DigestView';
import { SourcesView } from './views/SourcesView';
import { OrgsView } from './views/OrgsView';
import { CompareTray } from './components/Compare';
import { SitePanel } from './components/SitePanel';

const TABS: { id: View; label: string; hint: string }[] = [
  { id: 'map', label: 'Map', hint: 'Where projects are, by stage and size' },
  { id: 'tracker', label: 'Tracker', hint: 'Every site as a sortable, exportable row' },
  { id: 'calls', label: 'Call list', hint: 'Who to call this week, and why' },
  { id: 'orgs', label: 'Organisations', hint: 'Every firm in the record and the sites it is named on' },
  { id: 'digest', label: 'Digest', hint: 'What changed this week, and your watches' },
  { id: 'sources', label: 'Sources', hint: 'Where the data comes from and how fresh it is' },
];

export function App() {
  const s = useStore();
  const site = s.siteId ? s.byId.get(s.siteId) ?? null : null;
  const failing = s.connectors.filter((c) => !c.ok).length;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand" onClick={() => s.setView('map')} role="button" tabIndex={0}>
          <span className="brand-mark" aria-hidden="true">
            <i />
          </span>
          <div>
            <div className="brand-name">Signal</div>
            <div className="brand-sub">Data center build-out tracker</div>
          </div>
        </div>
        <nav className="tabs" aria-label="Views">
          {TABS.map((t) => (
            <button key={t.id} className={s.view === t.id ? 'tab active' : 'tab'} onClick={() => s.setView(t.id)} title={t.hint}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="fresh" title={s.meta ? `Built ${new Date(s.meta.generated_at).toLocaleString()}` : ''}>
          <span className={failing ? 'dot warn' : 'dot ok'} />
          {s.meta ? (
            <button className="linkish" onClick={() => s.setView('sources')}>
              Data refreshed {ago(s.meta.generated_at)}
              {failing ? ` · ${failing} source${failing > 1 ? 's' : ''} failing` : ''}
            </button>
          ) : (
            <span>Loading…</span>
          )}
        </div>
      </header>

      <main className="main">
        {!s.ready ? (
          <div className="empty">Loading data…</div>
        ) : s.error ? (
          <div className="empty">
            <h2>No data yet</h2>
            <p>{s.error}</p>
          </div>
        ) : (
          <>
            {/* The map stays mounted so it keeps its position when you switch views. */}
            <div className={s.view === 'map' ? 'view' : 'view hidden'}>
              <MapView active={s.view === 'map'} />
            </div>
            {s.view === 'tracker' && <TrackerView />}
            {s.view === 'calls' && <CallsView />}
            {s.view === 'orgs' && <OrgsView />}
            {s.view === 'digest' && <DigestView />}
            {s.view === 'sources' && <SourcesView />}
            {site && <SitePanel site={site} key={site.id} />}
            <CompareTray />
          </>
        )}
      </main>

      <footer className="foot">
        Independent project built from public records. Not affiliated with any organisation named in the data. Estimates are labelled; every other value links to its source.
      </footer>
    </div>
  );
}
