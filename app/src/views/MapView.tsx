import { useEffect, useMemo, useRef, useState } from 'react';
import { maplibregl } from '../lib/maplibre';
import type { GeoJSONSource, Map as MLMap, MapLayerMouseEvent } from 'maplibre-gl';
import { useStore } from '../lib/store';
import type { PowerCounty, Site } from '../lib/types';
import { STAGE_COLOR, STAGE_LABEL, STAGE_ORDER, fmtDate, fmtMW, fmtMonth } from '../lib/util';
import { Filters } from '../components/Filters';
import { GRID_LINES, SAT_BASEMAP } from '../lib/layers';

const STYLE = 'https://tiles.openfreemap.org/styles/positron';
const RED = '#E31936';
const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const POWER_SHOWN = 7;

const stageColorExpr: any = ['match', ['get', 'ds'], ...STAGE_ORDER.flatMap((s) => [s, STAGE_COLOR[s]]), '#888'];
const radius = (base: [number, number, number], k: [number, number, number], extra = 0): any => {
  const mw = ['sqrt', ['max', ['coalesce', ['get', 'mw'], 0], 0]];
  return ['interpolate', ['linear'], ['zoom'], 3, ['+', base[0] + extra, ['*', k[0], mw]], 8, ['+', base[1] + extra, ['*', k[1], mw]], 12, ['+', base[2] + extra, ['*', k[2], mw]]];
};
const R_BASE: [number, number, number] = [2.6, 4, 6];
const R_K: [number, number, number] = [0.26, 0.48, 0.85];

function toFC(sites: Site[]) {
  return {
    type: 'FeatureCollection' as const,
    features: sites.map((s) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
      properties: { id: s.id, name: s.name, ds: s.ds, mw: s.mw ?? 0, est: s.mwm === 'gensets' || s.mwm === 'sqft' || s.mw === null ? 1 : 0, new7: s.new7 ? 1 : 0, approx: s.loc === 'county' || s.loc === 'city' ? 1 : 0, owner: s.owner ?? '' },
    })),
  };
}

export function MapView({ active }: { active: boolean }) {
  const s = useStore();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<'filters' | 'latest'>('filters');
  const [layers, setLayers] = useState({ live: true, sat: false, heat: false, grid: false, power: false });
  const [gridNote, setGridNote] = useState<string | null>(null);
  const powerPop = useRef<maplibregl.Popup | null>(null);
  const powerRef = useRef(s.powerByFips);
  powerRef.current = s.powerByFips;
  const [playing, setPlaying] = useState(false);
  const popup = useRef<maplibregl.Popup | null>(null);
  const openRef = useRef(s.openSite);
  openRef.current = s.openSite;
  const byIdRef = useRef(s.byId);
  byIdRef.current = s.byId;

  const pipe = useMemo(() => s.visible.filter((x) => x.ds !== 'live'), [s.visible]);
  const live = useMemo(() => s.visible.filter((x) => x.ds === 'live'), [s.visible]);

  // ---- timeline -----------------------------------------------------------------
  const months = useMemo(() => {
    const end = s.meta?.today ?? new Date().toISOString().slice(0, 10);
    const out: string[] = [];
    let [y, m] = [2019, 1];
    const [ey, em] = end.split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
      out.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  }, [s.meta]);
  const tIndex = s.filters.until ? Math.max(0, months.indexOf(s.filters.until.slice(0, 7))) : months.length - 1;
  const setT = (i: number) => s.setFilters({ until: i >= months.length - 1 ? null : `${months[i]}-31` });
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const cur = s.filters.until ? months.indexOf(s.filters.until.slice(0, 7)) : months.length - 1;
      if (cur >= months.length - 1) setPlaying(false);
      else setT(cur + 1);
    }, 140);
    return () => clearInterval(id);
  });

  // ---- map init -------------------------------------------------------------------
  useEffect(() => {
    if (!el.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: STYLE,
      center: [-96.5, 38.6],
      zoom: 3.7,
      minZoom: 2.5,
      maxZoom: 17,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => {
      map.addSource('sat', { type: 'raster', tiles: [SAT_BASEMAP.tiles], tileSize: 256, maxzoom: SAT_BASEMAP.maxzoom, attribution: SAT_BASEMAP.attribution });
      map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } });
      map.addSource('counties', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'heat', type: 'fill', source: 'counties', layout: { visibility: 'none' }, paint: { 'fill-color': '#f47230', 'fill-opacity': 0, 'fill-outline-color': 'rgba(244,114,48,0.25)' } });

      const kv: any = ['coalesce', ['get', 'VOLTAGE'], 0];
      map.addSource('lines', { type: 'geojson', data: EMPTY, attribution: GRID_LINES.attribution });
      map.addLayer({
        id: 'lines',
        type: 'line',
        source: 'lines',
        layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#4a5a66',
          'line-opacity': 0.62,
          'line-width': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['>=', kv, 500], 1.5, ['>=', kv, 345], 1, 0.6], 12, ['case', ['>=', kv, 500], 3.6, ['>=', kv, 230], 2.4, 1.3]],
        },
      });

      map.addSource('power', { type: 'geojson', data: EMPTY });
      const pw: any = ['sqrt', ['max', ['get', 'mw'], 0]];
      map.addLayer({ id: 'power', type: 'circle', source: 'power', layout: { visibility: 'none' }, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, ['+', 3, ['*', 0.2, pw]], 8, ['+', 6, ['*', 0.45, pw]], 12, ['+', 9, ['*', 0.8, pw]]], 'circle-color': '#f47230', 'circle-opacity': 0.15, 'circle-stroke-color': '#d9601f', 'circle-stroke-width': 1.5 } });
      map.addLayer({ id: 'power-label', type: 'symbol', source: 'power', minzoom: 4.6, layout: { visibility: 'none', 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 10.5 }, paint: { 'text-color': '#9a3f0c', 'text-halo-color': '#fff', 'text-halo-width': 1.4 } });

      map.addSource('live', { type: 'geojson', data: toFC([]) });
      map.addLayer({ id: 'live', type: 'circle', source: 'live', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.6, 8, 3, 12, 5.5], 'circle-color': STAGE_COLOR.live, 'circle-opacity': 0.55, 'circle-stroke-color': '#fff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 3, 0, 9, 1] } });

      map.addSource('pipe', { type: 'geojson', data: toFC([]), cluster: true, clusterMaxZoom: 4, clusterRadius: 26, clusterProperties: { mw: ['+', ['get', 'mw']] } });
      map.addLayer({ id: 'clusters', type: 'circle', source: 'pipe', filter: ['has', 'point_count'], paint: { 'circle-color': '#27455C', 'circle-opacity': 0.88, 'circle-radius': ['interpolate', ['linear'], ['get', 'point_count'], 2, 11, 30, 19, 200, 30], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      map.addLayer({ id: 'cluster-count', type: 'symbol', source: 'pipe', filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
      map.addLayer({
        id: 'pipe',
        type: 'circle',
        source: 'pipe',
        filter: ['!', ['has', 'point_count']],
        layout: { 'circle-sort-key': ['-', 0, ['get', 'mw']] },
        paint: {
          'circle-radius': radius(R_BASE, R_K),
          'circle-color': stageColorExpr,
          'circle-opacity': ['case', ['==', ['get', 'est'], 1], 0.22, 0.9],
          'circle-stroke-color': ['case', ['==', ['get', 'est'], 1], stageColorExpr, '#ffffff'],
          'circle-stroke-width': ['case', ['==', ['get', 'est'], 1], 1.6, 1.5],
        },
      });
      map.addLayer({ id: 'pipe-new', type: 'circle', source: 'pipe', filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'new7'], 1]], paint: { 'circle-radius': radius(R_BASE, R_K, 4), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': RED, 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.9 } });
      map.addSource('sel', { type: 'geojson', data: toFC([]) });
      map.addLayer({ id: 'sel', type: 'circle', source: 'sel', paint: { 'circle-radius': radius(R_BASE, R_K, 7), 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#33393D', 'circle-stroke-width': 2.5 } });
      map.addLayer({ id: 'pipe-label', type: 'symbol', source: 'pipe', minzoom: 8.5, filter: ['!', ['has', 'point_count']], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-max-width': 12, 'symbol-sort-key': ['-', 0, ['get', 'mw']] }, paint: { 'text-color': '#33393D', 'text-halo-color': '#fff', 'text-halo-width': 1.4 } });

      const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'hover-pop' });
      popup.current = pop;
      for (const layer of ['pipe', 'live']) {
        map.on('mousemove', layer, (e: MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (!f) return;
          map.getCanvas().style.cursor = 'pointer';
          const site = byIdRef.current.get(f.properties.id);
          if (!site) return;
          const mw = site.mw !== null ? `${fmtMW(site.mw)}${site.mwm === 'gensets' || site.mwm === 'sqft' ? ' est.' : ''}` : 'MW not known';
          pop
            .setLngLat((f.geometry as any).coordinates)
            .setHTML(`<strong>${esc(site.name)}</strong><div>${STAGE_LABEL[site.ds]} · ${mw}</div><div class="pop-sub">${esc([site.county ? site.county + ' Co.' : null, site.st].filter(Boolean).join(', '))}${site.last ? ' · last signal ' + fmtDate(site.last) : ''}</div>`)
            .addTo(map);
        });
        map.on('mouseleave', layer, () => {
          map.getCanvas().style.cursor = '';
          pop.remove();
        });
        map.on('click', layer, (e: MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (f) openRef.current(f.properties.id);
        });
      }
      powerPop.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, offset: 10, className: 'power-pop', maxWidth: '340px' });
      map.on('click', 'power', (e: MapLayerMouseEvent) => {
        const g = powerRef.current.get(e.features?.[0]?.properties.fips);
        if (g) powerPop.current!.setLngLat([g.lon, g.lat]).setHTML(powerHtml(g)).addTo(map);
      });
      map.on('mouseenter', 'power', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'power', () => (map.getCanvas().style.cursor = ''));
      map.on('mousemove', 'lines', (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const subs = [f.properties.SUB_1, f.properties.SUB_2].filter((x: string) => x && !/^(TAP|UNKNOWN|NOT AVAILABLE)/i.test(x)).join(' to ');
        pop.setLngLat(e.lngLat).setHTML(`<strong>${Number(f.properties.VOLTAGE)} kV transmission line</strong><div>${esc(titleish(f.properties.OWNER ?? 'Owner not listed'))}</div>${subs ? `<div class="pop-sub">${esc(titleish(subs))}</div>` : ''}`).addTo(map);
      });
      map.on('mouseleave', 'lines', () => pop.remove());
      map.on('click', 'clusters', async (e: MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f) return;
        const src = map.getSource('pipe') as GeoJSONSource;
        const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
        map.easeTo({ center: (f.geometry as any).coordinates, zoom: zoom + 0.6 });
      });
      map.on('mouseenter', 'clusters', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'clusters', () => (map.getCanvas().style.cursor = ''));
      setLoaded(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // pulse on new-this-week rings
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded || !active) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    const tick = (t: number) => {
      if (map.getLayer('pipe-new')) map.setPaintProperty('pipe-new', 'circle-stroke-opacity', 0.45 + 0.5 * Math.abs(Math.sin(t / 700)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loaded, active]);

  // ---- data → map -----------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    (map.getSource('pipe') as GeoJSONSource).setData(toFC(pipe));
    (map.getSource('live') as GeoJSONSource).setData(toFC(layers.live ? live : []));
  }, [pipe, live, loaded, layers.live]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const site = s.siteId ? s.byId.get(s.siteId) : null;
    (map.getSource('sel') as GeoJSONSource).setData(toFC(site ? [site] : []));
    if (site && active) {
      const b = map.getBounds();
      const inside = b.contains([site.lon, site.lat]);
      if (!inside || map.getZoom() < 7) map.flyTo({ center: [site.lon, site.lat], zoom: Math.max(map.getZoom(), 10.5), speed: 1.6, padding: { right: 460, left: 0, top: 0, bottom: 0 } });
    }
  }, [s.siteId, loaded]); // eslint-disable-line

  // choosing states in the filter moves the map to them
  const stKey = s.filters.st.join(',');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded || !stKey) return;
    const pts = s.visible.filter((x) => x.lat && x.lon);
    if (!pts.length) return;
    const b = new maplibregl.LngLatBounds();
    for (const x of pts) b.extend([x.lon, x.lat]);
    map.fitBounds(b, { padding: { top: 90, bottom: 60, left: 340, right: 60 }, maxZoom: 9, duration: 700 });
  }, [stKey, loaded]); // eslint-disable-line

  // a search moves the map to what it found, after a short pause so it does not jump on every key
  const qKey = s.filters.q.trim();
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded || qKey.length < 3) return;
    const t = setTimeout(() => {
      const pts = s.visible.filter((x) => x.lat && x.lon);
      if (!pts.length || pts.length > 300) return;
      const b = new maplibregl.LngLatBounds();
      for (const x of pts) b.extend([x.lon, x.lat]);
      map.fitBounds(b, { padding: { top: 90, bottom: 60, left: 340, right: 60 }, maxZoom: 10, duration: 700 });
    }, 500);
    return () => clearTimeout(t);
  }, [qKey, loaded]); // eslint-disable-line

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    map.setLayoutProperty('sat', 'visibility', layers.sat ? 'visible' : 'none');
    map.setLayoutProperty('lines', 'visibility', layers.grid ? 'visible' : 'none');
    map.setLayoutProperty('power', 'visibility', layers.power ? 'visible' : 'none');
    map.setLayoutProperty('power-label', 'visibility', layers.power ? 'visible' : 'none');
    map.setPaintProperty('lines', 'line-color', layers.sat ? '#ffd27a' : '#4a5a66');
    if (!layers.power) powerPop.current?.remove();
    map.setLayoutProperty('heat', 'visibility', layers.heat ? 'visible' : 'none');
    map.setPaintProperty('pipe-label', 'text-color', layers.sat ? '#ffffff' : '#33393D');
    map.setPaintProperty('pipe-label', 'text-halo-color', layers.sat ? 'rgba(0,0,0,0.75)' : '#ffffff');
  }, [layers, loaded]);

  // power requests by county (grid filings that do not name the customer)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const st = s.filters.st;
    (map.getSource('power') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: s.power
        .filter((g) => !st.length || st.includes(g.st))
        .map((g) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [g.lon, g.lat] }, properties: { fips: g.fips, mw: g.mw, label: fmtMW(g.mw) } })),
    });
  }, [s.power, s.filters.st, loaded]);

  // transmission lines for the area on screen, fetched live from the public service
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const src = map.getSource('lines') as GeoJSONSource;
    if (!layers.grid) {
      setGridNote(null);
      return;
    }
    let ctl: AbortController | null = null;
    let timer = 0;
    const run = () => {
      const z = map.getZoom();
      if (z < GRID_LINES.minzoom) {
        src.setData(EMPTY);
        setGridNote('Zoom in to load lines');
        return;
      }
      const b = map.getBounds();
      const kvMin = GRID_LINES.minKv(z);
      const q = new URLSearchParams({
        where: `VOLTAGE>=${kvMin}`,
        geometry: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => v.toFixed(4)).join(','),
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        outFields: 'VOLTAGE,OWNER,SUB_1,SUB_2',
        outSR: '4326',
        f: 'geojson',
        maxAllowableOffset: (360 / (512 * 2 ** z)).toFixed(6),
        geometryPrecision: '4',
        resultRecordCount: '2000',
      });
      ctl?.abort();
      ctl = new AbortController();
      setGridNote('Loading lines…');
      fetch(`${GRID_LINES.query}?${q}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((gj) => {
          if (!gj?.features) throw new Error('no features');
          src.setData(gj);
          setGridNote(`${kvMin} kV and above${gj.features.length >= 2000 ? ', first 2,000' : ''}`);
        })
        .catch((e) => {
          if (e.name !== 'AbortError') setGridNote('Line service did not answer');
        });
    };
    const debounced = () => {
      clearTimeout(timer);
      timer = window.setTimeout(run, 350);
    };
    map.on('moveend', debounced);
    run();
    return () => {
      map.off('moveend', debounced);
      clearTimeout(timer);
      ctl?.abort();
    };
  }, [layers.grid, loaded]);

  const showPower = (g: PowerCounty) => {
    const map = mapRef.current;
    if (!map) return;
    setLayers((l) => ({ ...l, power: true }));
    map.flyTo({ center: [g.lon, g.lat], zoom: Math.max(map.getZoom(), 7.2), speed: 1.6 });
    powerPop.current?.setLngLat([g.lon, g.lat]).setHTML(powerHtml(g)).addTo(map);
  };

  // county heat: pipeline sites per county, loaded on first use
  const countiesLoaded = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded || !layers.heat) return;
    const apply = () => {
      const m = new Map<string, number>();
      for (const x of pipe) if (x.fips) m.set(x.fips, (m.get(x.fips) ?? 0) + 1);
      if (!m.size) {
        map.setPaintProperty('heat', 'fill-opacity', 0);
        return;
      }
      const expr: any[] = ['match', ['concat', ['get', 'STATE'], ['get', 'COUNTY']]];
      for (const [fips, n] of m) expr.push(fips, Math.min(0.62, 0.12 + 0.1 * Math.log2(n + 1)));
      expr.push(0);
      map.setPaintProperty('heat', 'fill-opacity', expr as any);
    };
    if (!countiesLoaded.current) {
      countiesLoaded.current = true;
      fetch('./data/counties.json')
        .then((r) => r.json())
        .then((gj) => {
          (map.getSource('counties') as GeoJSONSource).setData(gj);
          apply();
        });
    } else apply();
  }, [layers.heat, pipe, loaded]);

  useEffect(() => {
    if (active) mapRef.current?.resize();
  }, [active, s.siteId]);

  // ---- derived numbers for the strip ------------------------------------------------
  const k = useMemo(() => {
    let stated = 0;
    let announced = 0;
    let est = 0;
    let new7 = 0;
    let ahead = 0;
    for (const x of pipe) {
      if (x.mw) {
        if (x.mwm === 'stated' || x.mwm === 'utility_request') stated += x.mw;
        else if (x.mwm === 'announced') announced += x.mw;
        else est += x.mw;
      }
      if (x.new7) new7++;
      if (x.unann) ahead++;
    }
    return { stated, announced, est, new7, ahead };
  }, [pipe]);

  const powerByPlace = useMemo(() => new Map(s.power.map((g) => [`${g.st}|${g.county.toLowerCase()}`, g])), [s.power]);
  const powerFor = (f: { st: string | null; county?: string }) => (f.st && f.county ? powerByPlace.get(`${f.st}|${f.county.toLowerCase().replace(/^st /, 'st. ')}`) : undefined);
  const latest = useMemo(() => s.feed.filter((f) => (f.site || f.type === 'large_load') && (!s.filters.st.length || (f.st && s.filters.st.includes(f.st)))).slice(0, 100), [s.feed, s.filters.st]);
  const powerTotal = useMemo(() => s.power.reduce((a, g) => a + g.n, 0), [s.power]);

  return (
    <div className="mapwrap">
      <aside className="rail">
        <div className="rail-tabs">
          <button className={tab === 'filters' ? 'on' : ''} onClick={() => setTab('filters')}>
            Filters
          </button>
          <button className={tab === 'latest' ? 'on' : ''} onClick={() => setTab('latest')}>
            Latest signals
          </button>
        </div>
        {tab === 'filters' ? (
          <Filters layout="rail" />
        ) : (
          <ul className="latest">
            {latest.map((f) => (
              <li key={f.id}>
                <button
                  onClick={() => {
                    if (f.site) return s.openSite(f.site);
                    const g = powerFor(f);
                    if (g) showPower(g);
                    else if (f.url) window.open(f.url, '_blank', 'noopener');
                  }}
                >
                  <span className="latest-date">{fmtDate(f.date)}</span>
                  <span className="latest-type">
                    {f.ds && <i style={{ background: STAGE_COLOR[f.ds] }} />}
                    {s.meta?.types[f.type]?.label ?? f.type}
                    {f.st ? ` · ${f.st}` : ''}
                  </span>
                  <span className="latest-title">{f.site_name ?? f.title}</span>
                </button>
              </li>
            ))}
            {!latest.length && <li className="muted pad">No dated signals yet.</li>}
          </ul>
        )}
      </aside>

      <div className="mapbox">
        <div ref={el} className="map" />

        <div className="kpis">
          <div className="kpi">
            <b>{pipe.length.toLocaleString('en-US')}</b>
            <span>sites in the pipeline</span>
          </div>
          <div className="kpi">
            <b>{fmtMW(k.stated)}</b>
            <span>stated in filings</span>
          </div>
          <div className="kpi">
            <b>{fmtMW(k.announced)}</b>
            <span>announced, not yet filed</span>
          </div>
          <div className="kpi">
            <b>
              {fmtMW(k.est)}
              <em>est.</em>
            </b>
            <span>estimated from permits</span>
          </div>
          <div className="kpi">
            <b className="red">{k.new7}</b>
            <span>with a signal this week</span>
          </div>
          <div className="kpi">
            <b>{k.ahead}</b>
            <span>no press matched</span>
          </div>
        </div>

        <div className="layerbox">
          <div className="layerbox-title">Layers</div>
          {(
            [
              ['live', 'Live facilities'],
              ['power', `Power requests${powerTotal ? ` (${powerTotal})` : ''}`],
              ['grid', 'Transmission lines'],
              ['heat', 'County heat'],
              ['sat', 'Satellite'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className={key === 'power' && !powerTotal ? 'disabled' : ''}>
              <input type="checkbox" checked={layers[key]} disabled={key === 'power' && !powerTotal} onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })} />
              {label}
            </label>
          ))}
          {gridNote && <div className="layer-note">{gridNote}</div>}
        </div>

        <div className="legend">
          <div className="legend-row">
            {STAGE_ORDER.map((st) => (
              <span key={st} className="legend-item">
                <i style={{ background: STAGE_COLOR[st] }} />
                {STAGE_LABEL[st]}
              </span>
            ))}
          </div>
          <div className="legend-row sub">
            <span className="legend-item">
              <i className="solid" />
              MW stated
            </span>
            <span className="legend-item">
              <i className="hollow" />
              MW estimated or unknown
            </span>
            <span className="legend-item">
              <i className="ring" />
              New this week
            </span>
            <span className="legend-item">Bubble area = MW</span>
            {layers.power && (
              <span className="legend-item">
                <i className="power" />
                Grid requests by county, customer not named
              </span>
            )}
          </div>
        </div>

        <div className="timeline">
          <button className="btn icon" onClick={() => {
            if (!playing && tIndex >= months.length - 1) setT(0);
            setPlaying(!playing);
          }} aria-label={playing ? 'Pause' : 'Play the pipeline over time'}>
            {playing ? '❚❚' : '▶'}
          </button>
          <div className="timeline-main">
            <div className="timeline-label">
              <span>First signal on or before</span>
              <b>{s.filters.until ? fmtMonth(months[tIndex]) : 'Today'}</b>
            </div>
            <input type="range" min={0} max={months.length - 1} value={tIndex} onChange={(e) => {
              setPlaying(false);
              setT(Number(e.target.value));
            }} aria-label="Timeline: show sites whose first signal is on or before this month" />
            <div className="timeline-ticks">
              {months.filter((m) => m.endsWith('-01')).map((m) => (
                <span key={m}>{m.slice(0, 4)}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function titleish(v: string) {
  return v.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Llc|Inc|Co|Lp)\b/g, (m) => m.toUpperCase());
}

function powerHtml(g: PowerCounty) {
  const when = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v);
  const items = g.items
    .slice(0, POWER_SHOWN)
    .map(
      (x) =>
        `<li><a href="${esc(x.url ?? '#')}" target="_blank" rel="noopener">${esc(x.name ?? x.ref ?? 'Request')}</a>` +
        `<span>${x.mw ? fmtMW(x.mw) : 'MW not stated'}${x.date ? ' · filed ' + fmtDate(x.date) : ''}${x.in_service ? ' · power wanted ' + esc(when(x.in_service)) : ''}</span>` +
        `<em>${esc([x.utility, x.ref].filter(Boolean).join(' · '))}</em></li>`,
    )
    .join('');
  const dc = g.dc_mw ? `, ${fmtMW(g.dc_mw)} of it named as data center load` : '';
  return (
    `<strong>${esc(g.county)} County, ${g.st}</strong>` +
    `<div>${g.n} grid request${g.n === 1 ? '' : 's'} asking for ${fmtMW(g.mw)}${dc}.</div>` +
    `<div class="pop-sub">Filed with the grid operator. The end customer is not named, so these are not counted as sites.</div>` +
    `<ul>${items}</ul>` +
    (g.n > POWER_SHOWN ? `<div class="pop-sub">And ${g.n - POWER_SHOWN} more in this county.</div>` : '')
  );
}

function esc(v: string) {
  return v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
