// MapLibre v6 ships its worker as a separate module and looks for it next to the main file.
// Bundlers move the main file, so the worker has to be pointed at explicitly, once.
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(workerUrl);

export { maplibregl };
