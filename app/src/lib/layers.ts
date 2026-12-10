// Map overlays. Every source here is free and keyless; attribution is shown on the map.

export const SAT_BASEMAP = {
  // USGS National Map imagery: US public domain.
  tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
  maxzoom: 16,
  attribution: 'Imagery: USGS The National Map',
};

// HIFLD electric transmission lines (federal open data, archive copy hosted by Esri). Public domain, CORS open.
// Queried live for the area on screen, so nothing is bundled. See sources/registry/power_grid.yaml.
export const GRID_LINES = {
  query: 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/US_Electric_Power_Transmission_Lines/FeatureServer/0/query',
  minzoom: 5.5,
  attribution: 'Transmission lines: HIFLD open data (Esri archive)',
  /** Lowest voltage drawn at a zoom level: the backbone first, local lines as you zoom in. */
  minKv: (zoom: number) => (zoom < 7 ? 345 : zoom < 9 ? 230 : zoom < 11 ? 115 : 69),
};
