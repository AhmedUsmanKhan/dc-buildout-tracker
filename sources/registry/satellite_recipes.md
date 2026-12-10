# Satellite recipes for the data-center build-out tracker

Tested on 2026-12-08 with no account, no API key and no token. Every URL below was fetched in that session.
CORS was checked by sending `Origin: https://example.com`. Registry entries with full detail are in
`unconventional_satellite.yaml` (category `satellite`). Saved outputs are under
`data/raw/unconventional/<source_id>/`.

Test sites:

| Site | Point (lat, lon) | Crop bbox (minLon,minLat,maxLon,maxLat) | z14 tile (x/y) |
|---|---|---|---|
| Abilene TX campus | 32.501, -99.785 | -99.81,32.48,-99.75,32.52 | 3650 / 6626 |
| Loudoun VA (Ashburn) | 39.02, -77.46 | -77.49,39.00,-77.43,39.04 | 4666 / 6260 |

---

## Recipe 1. Before/after imagery slider

**Choice: Microsoft Planetary Computer. STAC search to pick two Sentinel-2 scenes, then the Planetary Computer data API
serves each scene as ordinary XYZ tiles.** Keyless, `access-control-allow-origin: *` on search, tiles and TileJSON,
so it runs straight from a browser with MapLibre or Leaflet. 10 m pixels: enough to see pads, halls, substations and
ponds, not enough to count generators.

### Step 1. Find one clear scene per date (0.8 to 1.3 s)

```
POST https://planetarycomputer.microsoft.com/api/stac/v1/search
Content-Type: application/json

{"collections":["sentinel-2-l2a"],
 "intersects":{"type":"Point","coordinates":[-99.78,32.50]},
 "datetime":"2026-09-01/2026-12-08",
 "query":{"eo:cloud_cover":{"lt":5}},
 "sortby":[{"field":"properties.datetime","direction":"desc"}],
 "limit":5,
 "fields":{"include":["id","properties.datetime","properties.eo:cloud_cover"],"exclude":["assets","links"]}}
```

Take `features[0].id`. Run it twice: once with the "before" window (for example `2023-05-01/2023-09-30`), once with the
"after" window. The `fields` block shrinks the reply to under 2 KB. The browser preflight (OPTIONS) returns 204 and
allows POST with `content-type`.

Scenes found and used:

| Site | When | Item id | Cloud % |
|---|---|---|---|
| Abilene | 2023-08-12 | `S2B_MSIL2A_20230812T170859_R112_T14SMB_20241025T052904` | 0.0004 |
| Abilene | 2026-12-07 | `S2B_MSIL2A_20261207T172719_R012_T14SMB_20261207T193520` | 0.001 |
| Loudoun | 2023-06-02 | `S2B_MSIL2A_20230602T155819_R097_T18STJ_20240911T111208` | 0.02 |
| Loudoun | 2026-11-10 | `S2B_MSIL2A_20261110T155459_R054_T18STJ_20261110T192229` | 0.001 |

### Step 2. Tile URL per scene (0.85 to 1.8 s per tile, JPEG, CORS *)

Template:

```
https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=sentinel-2-l2a&item={ITEM_ID}&assets=visual
```

Exact tiles fetched:

```
https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/14/3650/6626@1x?collection=sentinel-2-l2a&item=S2B_MSIL2A_20230812T170859_R112_T14SMB_20241025T052904&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/14/3650/6626@1x?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261207T172719_R012_T14SMB_20261207T193520&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/14/4666/6260@1x?collection=sentinel-2-l2a&item=S2B_MSIL2A_20230602T155819_R097_T18STJ_20240911T111208&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/14/4666/6260@1x?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261110T155459_R054_T18STJ_20261110T192229&assets=visual
```

TileJSON (0.4 s), if the map library prefers it:

```
https://planetarycomputer.microsoft.com/api/data/v1/item/tilejson.json?collection=sentinel-2-l2a&item={ITEM_ID}&assets=visual
```

Use `@2x` for 512 px tiles. Native detail tops out around z14; z15 and z16 are upsampled.

### Step 3. Wire the slider

Two raster sources, one per item id, in a swipe control (`maplibre-gl-compare` or `leaflet-side-by-side`). Store the
two item ids per project in the database so the page does no search at view time. Attribution: "Contains modified
Copernicus Sentinel data [year], served by Microsoft Planetary Computer".

### Step 4. No-map fallback: two static crops (2.2 to 2.4 s each)

```
https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-99.81,32.48,-99.75,32.52/768x512.png?collection=sentinel-2-l2a&item=S2B_MSIL2A_20230812T170859_R112_T14SMB_20241025T052904&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-99.81,32.48,-99.75,32.52/768x512.png?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261207T172719_R012_T14SMB_20261207T193520&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-77.49,39.00,-77.43,39.04/768x512.png?collection=sentinel-2-l2a&item=S2B_MSIL2A_20230602T155819_R097_T18STJ_20240911T111208&assets=visual
https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/-77.49,39.00,-77.43,39.04/768x512.png?collection=sentinel-2-l2a&item=S2B_MSIL2A_20261110T155459_R054_T18STJ_20261110T192229&assets=visual
```

The 2023 Abilene crop shows scrubland; the 2026 crop shows the built campus (eight halls and a substation). Saved in
`data/raw/unconventional/pc_data_api_tiles/` as `ab23_crop.png`, `ab26_crop.png`, `lo23_crop.png`, `lo26_crop.png`.

Optional false-colour or NDVI overlay from the same endpoint:

```
...&assets=B08&assets=B04&expression=(B08_b1-B04_b1)/(B08_b1%2BB04_b1)&rescale=-0.1,0.6&colormap_name=rdylgn
```

### Sharper or simpler layers (all tested)

| Option | URL pattern | Resolution, dates | Speed, CORS | Catch |
|---|---|---|---|---|
| NAIP through Planetary Computer | `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x?collection=naip&item={ID}&assets=image&asset_bidx=image%7C1,2,3` | 0.3 to 0.6 m; every 2 to 3 years | 1.2 s tile, 2.3 s crop, CORS * | Latest flight may predate construction. Items used: `tx_m_3209934_ne_14_060_20220726`, `tx_m_3209934_ne_14_060_20240930`, `va_m_3907761_sw_18_060_20231011_20240103`, `va_m_3907761_sw_18_030_20250810` |
| Esri Wayback | Releases: `https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json`. Tiles: `https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/{releaseNum}/{z}/{y}/{x}` (tested release 25982 = 2023-06-13 and 3692 = 2026-11-18, z16 tile `16/26504/14602`) | 0.3 to 0.6 m; 199 releases since 2014 | 0.9 to 1.2 s, CORS * | Release date is not capture date. Read the true date from `https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2026_r11/MapServer/identify?f=json&geometry=-99.785,32.501&geometryType=esriGeometryPoint&sr=4326&tolerance=0&mapExtent=-99.80,32.49,-99.77,32.51&imageDisplay=400,300,96&layers=all&returnGeometry=false` (Abilene: `SRC_DATE` 2025-11-21, 0.34 m, Vantor). Esri terms: display with attribution in non-commercial or internal apps; no extraction |
| EOX Sentinel-2 cloudless yearly mosaics | `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-{YEAR}_3857/default/g/{z}/{y}/{x}.jpg` (2018 to 2025; 2016 is `s2cloudless_3857`) | 10 m; one mosaic per year | 1.1 s, CORS reflects origin | Note the y/x order. 2017 onward is CC BY-NC-SA: non-commercial only. No 2026 layer yet |
| Planetary Computer mosaic | `POST https://planetarycomputer.microsoft.com/api/data/v1/mosaic/register` with a CQL2 search body, then `https://planetarycomputer.microsoft.com/api/data/v1/mosaic/{searchid}/tiles/WebMercatorQuad/{z}/{x}/{y}?collection=sentinel-2-l2a&assets=visual` | 10 m; any date window, nationwide in one layer | register 0.86 s, tile 1.3 s, CORS * | The older `/mosaic/tiles/{searchid}/...` path returns 404. Seams between scenes |
| NASA GIBS HLS daily | `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{YYYY-MM-DD}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png` | 30 m; daily, date sits in the URL | 1.1 s, CORS * | Max zoom 12; cloudy days are cloudy. Best for a simple date scrubber |

Not recommended: USGS NAIP ImageServer (9.9 s per image, one timed out, single epoch) and the public titiler.xyz
demo (works, but a demo with no service terms).

---

## Recipe 2. Automated ground-disturbance change score

**Choice: Planetary Computer `item/statistics` on a same-season Sentinel-2 pair, comparing the site box with a
surrounding control ring.** Six keyless POSTs per site (two searches, four statistics calls), 0.8 to 1.7 s each,
CORS *. Script: `data/raw/unconventional/pc_data_api_statistics/change_score.py` (standard library only).

### Step 1. Pick the least cloudy scene in each window

Same STAC call as Recipe 1, but with `"query":{"eo:cloud_cover":{"lt":10}}`,
`"sortby":[{"field":"properties.eo:cloud_cover","direction":"asc"}]`, `"limit":1`. Use the same months in both years
(for example `2023-10-15/2023-12-31` and `2026-10-01/2026-12-08`) so crops and leaf state cancel out.

### Step 2. Zonal statistics for three indices in one call

```
POST https://planetarycomputer.microsoft.com/api/data/v1/item/statistics?collection=sentinel-2-l2a&item={ITEM_ID}&expression=(B08-B04)/(B08%2BB04);((B11%2BB04)-(B08%2BB02))/((B11%2BB04)%2B(B08%2BB02));(B02%2BB03%2BB04)/3&asset_as_band=true&max_size=512
Content-Type: application/json

{"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[-99.805,32.490],[-99.765,32.490],[-99.765,32.512],[-99.805,32.512],[-99.805,32.490]]]}}
```

The three expressions are NDVI (vegetation), a bare-soil index, and visible brightness. The reply is the same Feature
with `properties.statistics`: `mean`, `std`, `count`, `sum`, `percentile_98`, `histogram` per expression.

Single-index check that was run on the polygon above: NDVI mean 0.221 (2023-08-12) and 0.161 (2026-12-07); NDVI
standard deviation 0.068 and 0.116.

### Step 3. Site against control ring

Call statistics twice per scene: once for the site box (half-height `h` = 0.011 degrees, half-width 1.2 `h`) and once
for a box three times larger. Ring mean = (sum_big - sum_site) / (count_big - count_site). For each index:

```
delta = (site_after - site_before) - (ring_after - ring_before)
texture_gain = (std_bright_site_after - std_bright_site_before) / std_bright_site_before
raw = (-delta_ndvi / 0.15) + (delta_bsi / 0.10) + (delta_bright / 400) + clamp(texture_gain, -1, 3) / 1.5
score = clamp(round(25 * raw), 0, 100)
```

### Results

| Site | Before scene | After scene | NDVI delta vs ring | Brightness delta | Texture gain | Score |
|---|---|---|---|---|---|---|
| Abilene campus 32.501,-99.785 | `S2B_MSIL2A_20231230T171729_R112_T14SMB_20231230T210933` | `S2C_MSIL2A_20261129T171651_R112_T14SMB_20261129T204408` | -0.124 | +1033 | 2.38 | 100 |
| Loudoun 39.02,-77.46 | `S2B_MSIL2A_20231119T160549_R097_T18STJ_20231119T202704` | `S2C_MSIL2A_20261029T160401_R097_T17SQD_20261029T193550` | -0.056 | +643 | 0.28 | 55 |
| Rural control 32.60,-99.95 | `S2B_MSIL2A_20231203T172709_R012_T14SMB_20241114T160141` | `S2C_MSIL2A_20261112T172551_R012_T14SMB_20261112T204847` | +0.003 | -76 | -0.14 | 0 |

Run it:

```
python3 change_score.py 32.501 -99.785
python3 change_score.py 39.02 -77.46 0.011 "2023-10-15/2023-12-15" "2026-10-15/2026-12-08"
```

Limits to state on the product: the weights are hand-set from three sites and need calibrating on a labelled set;
the score saturates at 100 for a fully built campus; a box centred on a geocoded address can miss the parcel (use the
parcel polygon when one is known); snow, burn scars and new solar farms also score; Loudoun is already built up, so
change there is diluted. Brightness and texture did most of the work, more than NDVI, in dry Texas scrub.

### Independent cross-checks (all keyless, all tested on Abilene)

| Check | Exact call | Result | Use |
|---|---|---|---|
| Sentinel-1 radar (works through cloud) | `POST https://planetarycomputer.microsoft.com/api/data/v1/item/statistics?collection=sentinel-1-rtc&item=S1D_IW_GRDH_1SDV_20261204T003513_20261204T003538_005748_00B0D8_rtc&expression=10*log10(vv);10*log10(vh)&asset_as_band=true&max_size=256` (before item `S1A_IW_GRDH_1SDV_20231225T003613_20231225T003638_051804_0641F2_rtc`, same relative orbit 107) | VV 98th percentile -5.7 dB to +3.9 dB; std 2.2 to 4.7 | Steel and walls going up. Compare same relative orbit only. The docs say this collection needs an account; the statistics call did not |
| NASA OPERA land-disturbance, yearly | `https://wvs.earthdata.nasa.gov/api/v1/snapshot?REQUEST=GetSnapshot&TIME=2025-01-01T00:00:00Z&BBOX=32.455,-99.83,32.545,-99.74&CRS=EPSG:4326&LAYERS=OPERA_L3_DIST-ANN-HLS_Color_Index&WRAP=none&FORMAT=image/png&WIDTH=600&HEIGHT=600` | Disturbed share of site box 1.8% (2023), 8.9% (2024), 36.2% (2025); outside 1.3%, 1.2%, 5.1% | A ready-made answer to "which year did clearing start". Count pixels with R+G+B above 90. Bbox is lat,lon order |
| VIIRS night lights | `https://wvs.earthdata.nasa.gov/api/v1/snapshot?REQUEST=GetSnapshot&TIME=2026-11-10T00:00:00Z&BBOX=32.2,-100.1,32.8,-99.4&CRS=EPSG:4326&LAYERS=VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance&WRAP=none&FORMAT=image/png&WIDTH=700&HEIGHT=600` (2023: `VIIRS_SNPP_GapFilled_BRDF_Corrected_DayNightBand_Radiance`, TIME 2023-11-20) | Campus grey level 71 (2023) to 199 to 215 (2026); downtown 237 to 249; rural 10 to 40 | Site is lit, so work or operations are under way. Rendered greyscale, not calibrated radiance; some dates return an empty image, retry another date |
| OpenStreetMap mappers | `POST https://overpass-api.de/api/interpreter` with `data=[out:json][timeout:60];(nwr(around:3500,32.501,-99.785)["building"="construction"];nwr(around:3500,32.501,-99.785)["landuse"="construction"];nwr(around:3500,32.501,-99.785)["telecom"="data_center"];nwr(around:3500,32.501,-99.785)["building"="data_center"];nwr(around:3500,32.501,-99.785)["power"="substation"](newer:"2024-01-01T00:00:00Z");way(around:3500,32.501,-99.785)["building"](newer:"2025-01-01T00:00:00Z")(if: length() > 400););out tags center meta 60;` (saved as `data/raw/unconventional/osm_overpass_construction_newer/op4.ql`) | `landuse=construction` named "Lancium Clean Campus", a 138 kV substation, 20+ `building=data_center` ways dated 2026-06-20 | Human confirmation plus building outlines. 44 to 59 s per query; the server refuses non-browser User-Agents (406) and is often at capacity (502) |

US-wide OpenStreetMap counts on 2026-12-08 (bbox 24.5,-125,49.5,-66.9): 1,946 features tagged `telecom=data_center`
or `building=data_center`; 804 edited since 2026-06-01; 76 tagged as under construction or proposed.

### Tested and rejected

- Landsat daytime thermal (`collection=landsat-c2-l2&assets=lwir11`): no heat signal. Abilene site minus ring was
  -0.18 C in August 2023 and -0.46 C in August 2026. Do not use as an "energised" indicator.
- Esri 10 m land cover (yearly): built share of the Abilene box only 7.4% (2022), 9.1% (2024), 17.5% (2025); graded
  pads are labelled rangeland. Too slow to react.
- Overture building footprints: works through DuckDB over S3 (61 to 68 s per bbox) and found the ten campus halls,
  but only the two newest monthly releases stay online, so a diff needs your own stored snapshot.
- Microsoft building footprints: last US upload 2026-02-23, no dates per building. Google Open Buildings Temporal:
  no US coverage.
- ohsome API v1: now returns a migration page instead of JSON.
- USGS 3DEP elevation: works (536.2 m at Abilene) but takes 10 s and has no before/after for grading.

### Operating notes

- Planetary Computer has no stated rate limit or service guarantee for anonymous use. Cache item ids and scores;
  one site costs six calls, so 1,000 sites is 6,000 calls: run it as a nightly batch at one call a second, not from the browser.
- Sentinel-2 revisits every 2 to 5 days, so a monthly re-score per site is realistic.
- Licences: Sentinel data is free with attribution; NAIP, Landsat and NASA layers are public domain; OpenStreetMap is ODbL.
