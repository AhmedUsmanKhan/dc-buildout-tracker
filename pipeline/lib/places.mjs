// Read a place out of a headline or a job location: "in Abilene, Texas", "Culpeper, VA", "Licking County, Ohio".
import { STATES, STATE_BY_NAME } from './util.mjs';

const NAMES = Object.values(STATES).sort((a, b) => b.length - a.length).map((n) => n.replace(/ /g, '\\s'));
const ST = `(${NAMES.join('|')}|${Object.keys(STATES).join('|')})`;
const TOWN = `([A-Z][a-zA-Z.'-]+(?:\\s[A-Z][a-zA-Z.'-]+){0,2})`;
// The state must end at a word boundary: "Siemens, NVIDIA" is not Nevada and "Bandwidth, INCOMPAS" is not Indiana.
const RE_TOWN = new RegExp(`${TOWN},\\s*${ST}(?![A-Za-z])`);
const RE_COUNTY = new RegExp(`${TOWN}\\sCounty(?:,\\s*${ST}(?![A-Za-z]))?`);
// A state name that is part of a company or newspaper name is not a place ("Texas Instruments", "Arkansas Democrat").
const RE_STATE = new RegExp(`\\b(${NAMES.join('|')})\\b(?!\\s(?:Instruments|Democrat|Gazette|Tribune|Times|Post|Journal|Standard|Observer|Monthly|Mutual|Life|Pacific|Avenue|Ave|Street))`);
const abbr = (v) => (v ? (v.length === 2 ? v : STATE_BY_NAME[v.toLowerCase().replace(/\s+/g, ' ')]) : null) ?? null;
const STOP = /^(The|A|An|In|At|Near|New|Data|Center|Centers|County|Planning|Board|Commission|City|Council|Why|How|What|After|Inside)$/;

/** @returns {{city?:string, county?:string, state?:string}|null} */
export function placeIn(text) {
  const t = String(text ?? '');
  let m = RE_COUNTY.exec(t);
  if (m) {
    const county = m[1].split(/\s/).filter((w) => !STOP.test(w) || w === 'New').join(' ');
    const state = abbr(m[2]) ?? abbr(RE_STATE.exec(t)?.[1]);
    if (county && state) return { county, state };
  }
  m = RE_TOWN.exec(t);
  if (m) {
    const words = m[1].split(/\s/);
    while (words.length > 1 && STOP.test(words[0]) && words[0] !== 'New') words.shift();
    return { city: words.join(' '), state: abbr(m[2]) };
  }
  m = RE_STATE.exec(t);
  if (m) return { state: abbr(m[1]) };
  return null;
}

/**
 * Every "Town, State" in a text, in order, without repeats. Used to tell a posting for one town from a posting
 * listed for several ("Sunnyvale, CA, Bellevue, WA" or "Mooresville, IN. Fort Wayne, IN.").
 * @returns {{city:string, state:string}[]}
 */
export function townsIn(text) {
  const out = [];
  const seen = new Set();
  const re = new RegExp(RE_TOWN.source, 'g');
  for (const m of String(text ?? '').matchAll(re)) {
    const words = m[1].split(/\s/);
    while (words.length > 1 && STOP.test(words[0]) && words[0] !== 'New') words.shift();
    const city = words.join(' ');
    const state = abbr(m[2]);
    const key = `${city.toLowerCase()}|${state}`;
    if (!state || seen.has(key)) continue;
    seen.add(key);
    out.push({ city, state });
  }
  return out;
}
