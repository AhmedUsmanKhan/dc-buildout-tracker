<img src="docs/banner.svg" alt="Signal: a data center build-out tracker from public records" width="100%">

# Signal

**Signal reads free public records (permits, grid requests, design registrations, crane notices, job postings, local news) and turns them into one map of US data center projects: who is building, how far along it is, and which firms to call.**

**Live demo: https://dc-buildout-tracker-nine.vercel.app** (a snapshot of the last refresh)

`38 sources → 9,726 records → 3,279 sites (1,617 not yet operating) → map, tracker, call list, organisations, digest`

It is built for teams that sell into data center design and construction: software, equipment and engineering vendors who need to know about a project while the design team is still being chosen.

## What to use it for

| You want to | Use | You get |
|---|---|---|
| See where projects are and how far along | **Map** | Every site, coloured by stage and sized by megawatts, with grid requests by county |
| Check one project before a call | **Site panel** (click a site) | Owner, size, stage, firms on record, and the public record behind each fact |
| Work a territory | **Tracker** | A sortable, filterable table; compare two or three sites side by side; export CSV for a CRM |
| Decide who to call first | **Call list** | Sites ranked by a fit score whose weights you can change |
| Find where a design firm or contractor is active | **Organisations** | Every site a firm is named on, and its role there |
| Brief a manager | **Digest** | What changed this week, month or quarter, risks, and a print-ready executive report (PDF) |
| Judge how far to trust it | **Sources** | Each feed, what kind of source it is, and when it last ran |

## What a site tells you

| Field | Where it comes from | Why it matters |
|---|---|---|
| Stage (rumor → land → power → design → construction → live) | The most advanced recent filing | Time outreach to the design window |
| Size in MW | Stated in a filing, or estimated from generators or floor area and labelled as an estimate | Size the opportunity |
| Owner and tenant | Permits, grid requests, registrations, project titles | Know the account |
| Design firm and contractor | Design registrations, stormwater and building permits | The firms that choose design tools (named on 212 sites) |
| Partner tie | A list of organisations you already have a relationship with (see below) | Where you already have a way in |
| No press matched | A filing in the last 18 months and no news or tracker record on the site (390 sites) | A lead to check first. It means no match was found, not that no coverage exists |
| Unnamed grid requests | Grid operator and utility queues, by county (297 requests, 69,632 MW) | Demand before any name is public |
| Ground change | Sentinel-2 satellite images, before and after (57 sites scored) | Confirms that work has started |
| Risks | Records of opposition, moratoria, denials, cancellations | A stalled project stays listed but ranks low |

## How it is built

| Layer | What it does | Where |
|---|---|---|
| **Connectors** | One file per source. Each fetches a public feed and returns records in one shape: date, place, organisations, facts, source link | `pipeline/connectors/` |
| **Privacy gate** | Keeps organisations only. Anything that could be a private person's name is dropped | `pipeline/lib/orgname.mjs` |
| **Resolve** | Merges records about the same place into one site, by distance and organisation | `pipeline/resolve.mjs` |
| **Enrich** | Sets stage, megawatts, owner, firms and fit score. Every value points to the record it came from | `pipeline/enrich.mjs` |
| **Build** | Writes the static JSON the app reads, the change log, the digest and `tracker.csv` | `pipeline/build.mjs` |
| **App** | A static React and TypeScript app with a MapLibre map. No database | `app/` |

Design choices:

- **Static by design.** The app is plain files, so it runs locally or on any static host. "Live" means the refresh has been run.
- **One record shape.** Adding a source means writing one connector file; nothing else changes. A paid data feed would plug in the same way.
- **Nothing invented.** Every fact links to its source and every estimate is labelled. A record that cannot be shown to be a data center project is left out.
- **No keys, no logins.** Every source is free and public.

## Data sources

38 connectors read 87 entries of a 658-entry source catalogue. The full list with licences is in [SOURCES.md](SOURCES.md).

| Group | Sources | What they add |
|---|---|---|
| **Power and grid** (7) | PJM, NYISO, BPA, Georgia Power, AEP, Salt River Project, Nevada and Wisconsin utility commissions | Large-load requests and new substations, often before a campus is public |
| **Permits and filings** (23) | Texas design registrations, California Energy Commission, FAA crane filings, EPA, Army Corps, state environment agencies, county and city permit portals, incentive registries | Owner, design firm, contractor, floor area, generators, dates |
| **Location datasets** (4) | PNNL data center atlas, OpenStreetMap, FracTracker tracker, Epoch AI | The baseline of what is built and proposed |
| **News, hiring and curated** (4) | GDELT news index, trade-press feeds, company job boards, a hand-curated partner project list | First press date, risk flags, where builders are staffing up |

## Run it

```bash
npm install
npm start
```

Then open http://localhost:8787.

| Command | What it does |
|---|---|
| `npm run refresh` | Pulls every source and rebuilds the data (a few minutes) |
| `npm run refresh:build` | Rebuilds from stored records without fetching |
| `npm run satellite` | Scores ground change on pipeline sites |
| `node pipeline/run.mjs --only=tdlr_tabs,faa_oeaaa` | Runs chosen connectors only |

A source that fails keeps its last good data and is flagged on the Sources screen. A scheduled refresh workflow is included in `.github/workflows/` and is switched off by default.

## Make it yours

| To change | Edit |
|---|---|
| The partner list (which organisations count as a way in) | `data/curated/orgs.yaml`, field `cadence_tie`. The list shipped here is an example built on companies with a public tie to Cadence's data center software |
| The fit score | The sliders on the Call list, or the defaults at the top of `pipeline/enrich.mjs` |
| The sources | Add a file in `pipeline/connectors/`; catalogue entries waiting to be wired are in `sources/registry/` |

## Accuracy and limits

Two independent reviewers judged a fixed sample of up to 20 records per connector against the live sources: **615 of 668 correct (92%)**. Details per connector are in [EVALS.md](EVALS.md).

- Most misses are dates and organisation names, not wrong facilities. Some incentive records carry the date they were posted, not signed.
- One large campus can appear as several rows.
- A design firm or contractor is named on a minority of sites; those are the strongest leads.
- Press matching is shallow, so treat "no press matched" as a prompt to check.
- Coverage is deepest where records are structured (Virginia, Texas, Arizona, California) and thinnest where they sit in PDFs.

## Credits and licence notes

Signal is an independent personal project. It is not affiliated with or endorsed by Cadence or any organisation named in the data.

The data belongs to its publishers. Notable terms: OpenStreetMap data is © OpenStreetMap contributors (ODbL); the FracTracker tracker is CC BY-NC, so it must be removed or licensed before any commercial use; other sources are public records or openly licensed datasets, listed with their terms in [SOURCES.md](SOURCES.md).
