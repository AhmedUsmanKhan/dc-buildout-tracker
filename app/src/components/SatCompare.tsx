import { useEffect, useRef, useState } from 'react';
import { maplibregl } from '../lib/maplibre';
import type { Map as MLMap } from 'maplibre-gl';
import type { SatResult, Site } from '../lib/types';
import { fmtDate } from '../lib/util';

// Sentinel-2 L2A (10 m, ESA Copernicus) through Microsoft Planetary Computer: free, no account or key.
const STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
const TILES = 'https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x';

interface Scene {
  id: string;
  date: string;
  cloud: number;
}

async function findScene(lat: number, lon: number, from: string, to: string): Promise<Scene | null> {
  for (const maxCloud of [8, 25, 60]) {
    const r = await fetch(STAC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collections: ['sentinel-2-l2a'],
        intersects: { type: 'Point', coordinates: [lon, lat] },
        datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
        query: { 'eo:cloud_cover': { lt: maxCloud } },
        sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
        limit: 1,
        fields: { include: ['id', 'properties.datetime', 'properties.eo:cloud_cover'], exclude: ['assets', 'links', 'geometry', 'bbox'] },
      }),
    });
    if (!r.ok) throw new Error(`Imagery search failed (${r.status})`);
    const j = await r.json();
    const f = j.features?.[0];
    if (f) return { id: f.id, date: f.properties.datetime.slice(0, 10), cloud: Math.round(f.properties['eo:cloud_cover']) };
  }
  return null;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

function style(scene: Scene, site: Site): any {
  return {
    version: 8,
    sources: {
      s2: { type: 'raster', tiles: [`${TILES}?collection=sentinel-2-l2a&item=${scene.id}&assets=visual&format=png`], tileSize: 256, minzoom: 8, maxzoom: 14, attribution: 'Contains modified Copernicus Sentinel data · Microsoft Planetary Computer' },
      site: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [site.lon, site.lat] } } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#1d2428' } },
      { id: 's2', type: 'raster', source: 's2' },
      { id: 'site', type: 'circle', source: 'site', paint: { 'circle-radius': 9, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
    ],
  };
}

export function SatCompare({ site, sat }: { site: Site; sat: SatResult | null }) {
  const thisYear = new Date().getFullYear();
  const [beforeYear, setBeforeYear] = useState(thisYear - 3);
  const [before, setBefore] = useState<Scene | null>(null);
  const [after, setAfter] = useState<Scene | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'none'>('loading');
  const [split, setSplit] = useState(50);
  const aEl = useRef<HTMLDivElement>(null);
  const bEl = useRef<HTMLDivElement>(null);
  const maps = useRef<MLMap[]>([]);
  const approx = site.loc === 'county' || site.loc === 'city';

  // latest clear scene
  useEffect(() => {
    if (approx) return;
    let live = true;
    setStatus('loading');
    const now = new Date();
    findScene(site.lat, site.lon, iso(new Date(now.getTime() - 150 * 86400e3)), iso(now))
      .then((sc) => {
        if (!live) return;
        setAfter(sc);
        if (!sc) setStatus('none');
      })
      .catch(() => live && setStatus('error'));
    return () => {
      live = false;
    };
  }, [site.id]); // eslint-disable-line

  // matching-season scene in the chosen earlier year (same months, so vegetation is comparable)
  useEffect(() => {
    if (!after || approx) return;
    let live = true;
    setStatus('loading');
    const m = new Date(after.date + 'T00:00:00Z');
    const from = new Date(Date.UTC(beforeYear, m.getUTCMonth() - 2, 1));
    const to = new Date(Date.UTC(beforeYear, m.getUTCMonth() + 2, 28));
    findScene(site.lat, site.lon, iso(from), iso(to))
      .then((sc) => {
        if (!live) return;
        setBefore(sc);
        setStatus(sc ? 'idle' : 'none');
      })
      .catch(() => live && setStatus('error'));
    return () => {
      live = false;
    };
  }, [after, beforeYear]); // eslint-disable-line

  useEffect(() => {
    if (!before || !after || !aEl.current || !bEl.current) return;
    const opts = { center: [site.lon, site.lat] as [number, number], zoom: 13.4, minZoom: 10, maxZoom: 15.5, attributionControl: false as const };
    const a = new maplibregl.Map({ container: aEl.current, style: style(before, site), ...opts });
    const b = new maplibregl.Map({ container: bEl.current, style: style(after, site), ...opts });
    b.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    maps.current = [a, b];
    let busy = false;
    const sync = (from: MLMap, to: MLMap) => () => {
      if (busy) return;
      busy = true;
      to.jumpTo({ center: from.getCenter(), zoom: from.getZoom(), bearing: from.getBearing() });
      busy = false;
    };
    a.on('move', sync(a, b));
    b.on('move', sync(b, a));
    return () => {
      a.remove();
      b.remove();
      maps.current = [];
    };
  }, [before?.id, after?.id]); // eslint-disable-line

  if (approx)
    return (
      <section>
        <p className="callout">The records give only a county or city for this site, so there is no exact spot to compare imagery for yet.</p>
      </section>
    );

  const years = [];
  for (let y = thisYear - 1; y >= 2017; y--) years.push(y);

  return (
    <>
      <section>
        <div className="row between">
          <h3>Before and after</h3>
          <label className="note">
            Compare with{' '}
            <select className="input small" value={beforeYear} onChange={(e) => setBeforeYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="sat">
          {before && after ? (
            <>
              <div className="sat-map" ref={aEl} />
              <div className="sat-map top" ref={bEl} style={{ clipPath: `inset(0 0 0 ${split}%)` }} />
              <div className="sat-divider" style={{ left: `${split}%` }} />
              <span className="sat-tag left">{fmtDate(before.date)}</span>
              <span className="sat-tag right">{fmtDate(after.date)}</span>
            </>
          ) : (
            <div className="sat-empty">{status === 'error' ? 'The imagery service did not respond. Try again in a moment.' : status === 'none' ? 'No clear scene found for that period. Pick another year.' : 'Finding clear Sentinel-2 scenes…'}</div>
          )}
        </div>
        <input className="sat-range" type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label="Drag to compare the earlier and later image" />
        <p className="note">
          Sentinel-2 true colour at 10 m per pixel, fetched live. Scenes are the clearest ones in matching months{before && after ? ` (cloud ${before.cloud}% and ${after.cloud}%)` : ''}. Large campuses show clearly; single buildings are only a few pixels wide.
        </p>
      </section>

      <section>
        <h3>
          Ground-change check <span className="est">experimental</span>
        </h3>
        {sat && sat.before && sat.after ? (
          <>
            <p className="summary">{sat.label}</p>
            <table className="facts">
              <tbody>
                <tr>
                  <th>Change score</th>
                  <td>
                    <b>{sat.score ?? '—'}</b> out of 100 <span className="est">estimate</span>
                  </td>
                </tr>
                <tr>
                  <th>Scenes compared</th>
                  <td>
                    {fmtDate(sat.before.date)} and {fmtDate(sat.after.date)}
                  </td>
                </tr>
                <tr>
                  <th>Vegetation index on the site</th>
                  <td>
                    {sat.before.ndvi?.toFixed(2) ?? '—'} then, {sat.after.ndvi?.toFixed(2) ?? '—'} now
                    {sat.delta !== null ? ` (${sat.delta > 0 ? '+' : ''}${sat.delta.toFixed(2)} against the land around it)` : ''}
                  </td>
                </tr>
                {sat.texture !== undefined && (
                  <tr>
                    <th>Surface texture</th>
                    <td>{sat.texture > 0 ? `${Math.round(sat.texture * 100)}% more varied` : 'no more varied'} than before (roofs, pads and roads raise it)</td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="note">
              Two cloud-free Sentinel-2 scenes from the same season, about 1.8 km around the site, compared with the land surrounding it. The score mixes vegetation loss, bare soil, brightness and texture with hand-set weights, so treat it as a
              reason to look at the images above. Snow, fire scars and new solar farms also score. Checked {fmtDate(sat.checked)}.
            </p>
          </>
        ) : sat ? (
          <p className="note">{sat.label}</p>
        ) : (
          <p className="note">Not computed for this site yet. The refresh checks the highest-scoring pipeline sites first.</p>
        )}
      </section>
    </>
  );
}
