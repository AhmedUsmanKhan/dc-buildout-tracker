# Evaluations

Reviewed 2026-12-08 by two independent reviewers who did not write the connectors. Regenerate with `node pipeline/evals.mjs report` after editing `data/evals/judgements.yaml`.

## 1. Extraction spot checks, per connector

Method: 20 records per connector (all of them where a connector has fewer), chosen by a hash of the record id so the sample is the same on every run. A record is **correct** when it is about a data center project or facility, its place, date and organisation match the source record, and its link leads to that record or its publisher. The sampled rows are in `data/evals/sample.json`; the judgements and the reason for every miss are in `data/evals/judgements.yaml`.

| Connector | Records | Sampled | Correct | Precision | What the misses were |
|---|---:|---:|---:|---:|---|
| aep_tx_projects | 3 | 3 | 3 | 100% | All three pages opened and confirmed. |
| bpa_load | 115 | 20 | 19 | 95% | All 20 match the live queue. One row is placed in Washington; the county is in Oregon (the error is in the source sheet). 17 of 20 are ordinary utility load with no stated end use. |
| ca_cec_sppe | 65 | 20 | 19 | 95% | One order dated by a late re-filing, six months after it was adopted. 11 of 20 have state-level place only. |
| city_permits | 186 | 20 | 18 | 90% | Two real permits for single server rooms inside offices. |
| city_permits_tx_oh | 42 | 20 | 20 | 100% | All match the city portals. Four rows cover one Microsoft campus. |
| epa_echo | 371 | 20 | 19 | 95% | One row with the state stored as the city. Facility names are stored as organisations on several rows. |
| epa_stormwater | 355 | 20 | 19 | 95% | A fiber network hub, not a data center (judged from name and address). |
| epoch_ai | 554 | 20 | 17 | 85% | One forecast row shown as observed; two rows with no place although the source text names it. Owners named in titles are often not stored. |
| faa_oeaaa | 330 | 20 | 17 | 85% | Two rows carry the nearest city from the filing, not the real town; one matched with no data center evidence on the filing. |
| fractracker | 1751 | 20 | 18 | 90% | One wrong town; one managed-IT office. Dates are when the tracker entry was created. |
| ga_power_large_load | 115 | 20 | 20 | 100% | Rows found in the utility report. Name and location are withheld by the utility; the segment mixes data centers and crypto. |
| gdelt_news | 10 | 10 | 8 | 80% | Two moratorium policy stories, not projects. Place is state-level only. |
| incentives_tx_or | 16 | 16 | 10 | 63% | Dated by when the record was reported to the state, 1.5 to 8 years after signing. One duplicate. |
| jobs_greenhouse | 65 | 20 | 18 | 90% | One set of office roles; one town name copied from a typo on the job board. |
| local_land_cases | 34 | 20 | 20 | 100% | All match the county map layers. |
| loudoun_pipeline | 85 | 20 | 15 | 75% | Rezoning and legislative applications titled as site plans. Undated. |
| maricopa_air | 84 | 20 | 20 | 100% | All 20 match the county layer. |
| nyiso_load | 45 | 20 | 20 | 100% | All 20 match the live queue. Two are crypto-mining loads, labelled as such. |
| osm | 1628 | 20 | 19 | 95% | A school's IT building. 11 of 20 have coordinates but no town. |
| pa_bulletin | 12 | 12 | 12 | 100% | Checked against the bulletin pages. |
| partner_projects | 29 | 20 | 17 | 85% | Hand-curated list: one forecast used as the date, and two rows that called a tenant the developer (corrected after the review). |
| pjm_m3 | 178 | 20 | 20 | 100% | Could only be checked by web search; one megawatt figure differs from an earlier slide and is unresolved. |
| pnnl_atlas | 1766 | 20 | 18 | 90% | One building under construction shown as operating; one site with no evidence of a data center. Undated. |
| srp_projects | 3 | 3 | 2 | 67% | Dated by the web page's "last updated" stamp. |
| state_air_registries | 54 | 20 | 20 | 100% | Match the state registers. 16 of 20 undated. |
| state_filings | 51 | 20 | 20 | 100% | Match the state records. |
| state_utility_dockets | 10 | 10 | 10 | 100% | Match the docket lists. Links go to the list, not the case. |
| tceq_registry | 167 | 20 | 19 | 95% | Date belongs to the site's earlier occupant. A contractor appears as applicant on some rows. |
| tdlr_tabs | 83 | 20 | 19 | 95% | One project reported elsewhere as a Bitcoin mine; the record text does not say so. |
| trade_news | 1 | 1 | 1 | 100% | One record; the article could not be opened. |
| tx_incentives | 13 | 13 | 7 | 54% | Dated by the state's posting date, up to seven years after the agreement. Three rows have state-level place only. |
| usace_permits | 100 | 20 | 18 | 90% | One crypto-hosting site (now screened out); one consultant stored as applicant. |
| va_county_permits | 521 | 20 | 20 | 100% | Match the county tables. Owner is the current parcel owner. |
| va_deq_air | 197 | 20 | 18 | 90% | Two organisation names that are not companies. Facility names with site codes are stored as organisations. Undated. |
| va_deq_stormwater | 140 | 20 | 19 | 95% | A road improvement. The contractor is shown as applicant on six rows. |
| va_deq_water | 58 | 20 | 20 | 100% | Match the state layer. Undated; no organisation named. |
| va_gensets | 334 | 20 | 20 | 100% | Match the source file. |
| va_local | 149 | 20 | 16 | 80% | Private landowners stored as owners on one row and case titles stored as developers on three (both fixed after the review). |
| **All connectors** | 9720 | 668 | 615 | **92%** | |

## 2. Completeness, measured on every record

Counted by the script, not judged. "Exact place" means coordinates or a geocoded street address; the rest are placed at a town or county centre and drawn as approximate.

| Connector | Records | Has a source link | Dated | Exact place | Names an organisation |
|---|---:|---:|---:|---:|---:|
| aep_tx_projects | 3 | 100% | 100% | 0% | 100% |
| bpa_load | 115 | 100% | 100% | 0% | 100% |
| ca_cec_sppe | 65 | 100% | 100% | 26% | 48% |
| city_permits | 186 | 100% | 100% | 45% | 42% |
| city_permits_tx_oh | 42 | 100% | 100% | 74% | 36% |
| epa_echo | 371 | 100% | 0% | 100% | 97% |
| epa_stormwater | 355 | 100% | 100% | 100% | 93% |
| epoch_ai | 554 | 100% | 71% | 37% | 14% |
| faa_oeaaa | 330 | 100% | 100% | 100% | 77% |
| fractracker | 1751 | 100% | 100% | 100% | 62% |
| ga_power_large_load | 115 | 100% | 100% | 0% | 100% |
| gdelt_news | 10 | 100% | 100% | 0% | 30% |
| incentives_tx_or | 16 | 100% | 38% | 0% | 100% |
| jobs_greenhouse | 65 | 100% | 100% | 0% | 100% |
| local_land_cases | 34 | 100% | 71% | 100% | 0% |
| loudoun_pipeline | 85 | 100% | 0% | 100% | 0% |
| maricopa_air | 84 | 100% | 0% | 100% | 100% |
| nyiso_load | 45 | 100% | 100% | 0% | 100% |
| osm | 1628 | 100% | 0% | 100% | 57% |
| pa_bulletin | 12 | 100% | 100% | 0% | 100% |
| partner_projects | 29 | 100% | 100% | 0% | 100% |
| pjm_m3 | 178 | 100% | 98% | 0% | 100% |
| pnnl_atlas | 1766 | 100% | 0% | 100% | 66% |
| srp_projects | 3 | 100% | 100% | 0% | 100% |
| state_air_registries | 54 | 100% | 11% | 100% | 76% |
| state_filings | 51 | 100% | 100% | 39% | 73% |
| state_utility_dockets | 10 | 100% | 100% | 0% | 100% |
| tceq_registry | 167 | 100% | 96% | 38% | 99% |
| tdlr_tabs | 83 | 100% | 100% | 46% | 100% |
| trade_news | 1 | 100% | 100% | 0% | 0% |
| tx_incentives | 13 | 100% | 100% | 0% | 92% |
| usace_permits | 100 | 100% | 79% | 100% | 37% |
| va_county_permits | 521 | 100% | 63% | 97% | 45% |
| va_deq_air | 197 | 100% | 0% | 100% | 97% |
| va_deq_stormwater | 140 | 100% | 100% | 100% | 99% |
| va_deq_water | 58 | 100% | 0% | 100% | 0% |
| va_gensets | 334 | 100% | 100% | 96% | 100% |
| va_local | 149 | 100% | 34% | 100% | 11% |

## 3. How to read these numbers

The sample was judged by two independent reviewers who did not write the connectors, each covering 19 of them. For every connector at least three records were opened at the live source or checked on the web. A third reviewer read the output as a sales user would; those findings are summarised in the README. The verdicts apply to the sample as it stood before the fixes noted in the table.

Each sampled record was judged from the stored record and the cached copy of the source row. A smaller set was opened at the source: both ends of the three lead-time stories, the Texas registry rows for one site, the Hutto incentive agreement, the permit scopes for Los Angeles, Chicago and Mesa, and the text of the FAA filings.

"Correct" means the record is about a data center project or facility, its place, date and organisation match the source row, and its link leads to that row or its publisher. It does not mean the source itself is right. FracTracker, OpenStreetMap and the PNNL atlas are other people's compilations, and they are labelled as such in the app.

A second reviewer can repeat the check. `node pipeline/evals.mjs sample` prints the same rows every time, and the judgements are in `data/evals/judgements.yaml`.

## 4. What the first pass found

The table above is the second pass. The first pass was worse, and the check paid for itself. Every problem below was fixed in the connector and the sample was drawn again.

| Connector | First pass | What was wrong | Fix |
|---|---|---|---|
| epa_stormwater | 9 of 20 | The federal name search returned every construction site in Arizona, including housing tracts and road works | Keep a row only when the project name says data center or names a data center company; 421 rows dropped |
| partner_projects | 14 of 20 | Six rows were equipment factories and test labs, mapped as if they were data centers | Supplier plants are excluded |
| trade_news | about 2 of 14 | Three wrong places ("Siemens, NVIDIA" read as Nevada) and mostly product news | Stricter place rule and a project-words rule; one record left |
| tdlr_tabs | field errors | Square feet read ten times too large; "Review Complete" read as operating | Both corrected; Amazon's Floydada site moved from "live, 227 MW" to "design, 23 MW estimated" |
| bpa_load | 17 of 20 | A mine, a smelter and a chip plant counted as data center demand | Requests that name another industry are skipped |
| state_filings | 17 of 20 | A brewery and food plants in Oregon's incentive list | Oregon rows must name a data center |
| tceq_registry | 17 of 20 | One site showed "Cadence" as the applicant, a contractor's short name on a stormwater row | The air-permit party is preferred, and a bare "Cadence" is never shown |
| maricopa_air | 18 of 20 | A permanently shut facility shown as pending | Shut facilities are skipped |
| city_permits | 19 of 20 | A person's name inside an owner field | New rule in the privacy gate, and the gate now runs again at build time |
| nyiso_load | 19 of 20 | A Rockland County request filed under New Jersey | State is corrected from the county |
| pjm_m3 | 19 of 20 | "A data center developer" stored as an organisation | Placeholder names are dropped |
| faa_oeaaa | 19 of 20 | A filing matched because its location line named a neighbouring data center | Location lines that give directions are not used for matching |
| fractracker | 19 of 20 | A law firm listed as the developer | Law firms are not developers |
| epoch_ai | 19 of 20 | A forecast completion date used as the record's date | Dates after today are dropped |
| tx_incentives | 12 of 13 | An investment pledge labelled as the agreement value | Labelled as a pledge |
| va_deq_stormwater | 19 of 20 | Directions in the town field; acreage printed as 99.57000000000001 | Both corrected |

Two shared rules also came out of the check. Dates before 1990 are treated as missing, because agencies use 0001-01-01 for "no date". Lead times longer than 1,095 days are not shown, because a gap that long usually means an older permit on the same land.

## 5. Merging records into sites

9,117 records became 3,284 sites. 1,426 sites are backed by two or more sources and 580 by three or more.

I checked 15 sites with three or more sources, chosen by hash. Twelve were clean merges. One held a record I could not place. Two were over-merged: a proposed project in DeKalb, Illinois was folded into Meta's campus next to it, and two Sabey campuses in Seattle that sit a short distance apart became one site.

Three of the 15 carried a poor name. The site took the name of a shell company or of a crane filing ("Wheeler Survey Company" for Google's Arcola campus) because that record arrived first. The owner field was right on these; the name was not.

Under-merging is the larger problem in rural Texas. Google's two campuses in Haskell County appear as nine entries, because each contractor files under its own name and Google's land company is not linked to Google. I tried linking the land company to Google. That folded the north and south campuses into one site, so the link was removed and the connection is stated in the site summary instead.

This is a check on 15 sites, not a measured merge rate. A labelled set of a few hundred sites would be the next step.

## 6. Stage, megawatts and lead time

Stage rules were not scored separately. The spot check found and fixed two stage errors: Texas "Review Complete" read as operating, and a shut facility in Maricopa County read as pending.

Megawatts carry one of three labels. "Filed" comes from a utility request or permit. "Announced" comes from a company or a tracker. "Estimated" is computed from generators or floor area and is always shown as an estimate. The pipeline totals are 10,201 MW filed, 261,386 MW announced and 79,294 MW estimated. The announced figure is mostly campus-at-full-build numbers and should not be added to the other two.

Lead time is the gap between the first dated filing on a site and the first press report the pipeline matched to it. It is set on 12 pipeline sites, with a median of 205 days. It is not hand-checked, and the app says so. It is an upper bound: an earlier article that the pipeline did not find would shorten it.

Three stories were checked by hand against both documents and are shown in the app's Digest. Five candidates were rejected on checking, because the press had the story first or because nothing tied the filing to the project. They are listed in `DEMO.md` too.

## 7. Privacy check

The tool stores organisations only. Every organisation name passes a gate (`pipeline/lib/orgname.mjs`) when the record is created and again when the app data is built.

The first audit of stored names found about fifty that looked like a person's name, mostly individual landowners on permits. After the gate was tightened, the audit finds none. The spot check then found one more pattern, a person's name joined to a company with "&", and a rule was added for it.

Contact names, e-mail addresses and phone numbers in source records are never requested or stored.

## 8. Known misses

- Design firms and contractors are named on a minority of sites: a design firm on 51 pipeline sites and a contractor on 96. They come only from Texas design registrations, city permits, stormwater notices and FAA sponsor fields.
- Press coverage is thin. Free news archives are shallow, so "not yet in the press" (791 pipeline sites) means no coverage was matched, not that none exists.
- Seven connectors have no dates on most rows (the Virginia air and water layers, Maricopa County, Loudoun County, EPA air records, OpenStreetMap, the PNNL atlas). Those records set a stage but cannot show how early a signal was.
- Industry codes over-include. EPA and Texas registry rows selected by the data-processing code bring in some enterprise sites, an oil company site and a power station.
- Crypto mines are filed as data centers in several sources. They are labelled where the source says so.
- The satellite change score covers 61 sites. It is a prompt to look at the imagery, not a measurement.
