// The privacy gate. Public records sometimes list a private person as owner, applicant or sponsor.
// This project stores organisations only, so every organisation name passes through here before a
// signal is created. A name is kept when it is a known organisation, reads as a business or public
// body, or cannot be a person's name; anything that could be "Firstname Lastname" is dropped.
// The gate errs on the side of dropping: losing an oddly named company is cheaper than storing a person.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { CURATED } from './paths.mjs';

// Words that only a business or public body carries.
const STRONG = /\b(llc|l\.l\.c|inc|incorporated|corp|corporation|co|company|companies|lp|llp|ltd|limited|plc|group|partners|partnership|associates|architects?|architecture|engineers?|engineering|construction|constructors|contractors?|contracting|builders|electric|electrical|mechanical|services?|systems|properties|holdings|development|developers|realty|data|datacent(er|re)s?|digital|technolog(y|ies)|design|consulting|consultants|city|county|university|authority|district|utilit(y|ies)|power|energy|cloud|global|international|health|healthcare|hospitals?|insurance|mutual|financial|capital|investments?|investing|ventures?|resources|communications|wireless|telecom|fiber|networks?|infrastructure|blockchain|mining|platforms?|laborator(y|ies)|institute|institution|academy|college|agency|department|commission|township|borough|airport|national|rigging|erectors|erection|precast|lifting|welding|excavation|concrete|industries|industrial|enterprises|management|logistics|facility|solutions|americas?|usa|alliance|association|foundation|software|semiconductors?|hosting|colocation|critical|innovations|bancorp|cooperative|coop)\b|&/i;
// Business words that are also common surnames: they count only in a name of three or more words.
const WEAK = /\b(park|parks|crane|steel|church|nation|port|state|town|village|board|gas|oil|water|bank|school|federal|station|works|homes|trust|project|campus|cent(er|re)s?|grid|estate|gateway|hub|tech|labs?)\b/i;
// Real companies whose names read like a person's.
const ALLOW = new Set(['merrill lynch', 'lamb weston', 'freddie mac', 'fannie mae', 'central hudson', 'rolls royce', 'volvo penta', 'iron mountain', 'wells fargo', 'morgan stanley', 'goldman sachs', 'kimley horn', 'je dunn', 'jp morgan chase', 'jpmorgan chase', 'eagle rock', 'frost bank', 'ryan homes', 'open ai', 'first solar']);
const PERSONAL = /\b(living trust|family trust|revocable|irrevocable|estate of|trustee|heirs)\b/i;

let known = null;
function knownNames() {
  if (known) return known;
  known = new Set();
  try {
    const doc = YAML.parse(readFileSync(path.join(CURATED, 'orgs.yaml'), 'utf8'));
    for (const r of Array.isArray(doc) ? doc : (doc?.orgs ?? doc?.organizations ?? [])) {
      for (const a of [r?.name, ...(r?.aliases ?? [])]) if (a) known.add(String(a).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
    }
  } catch { /* no table yet: the word rules still apply */ }
  return known;
}
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function passes(n) {
  if (!n || n.length < 2 || /[{}\\]/.test(n)) return false;
  if (PERSONAL.test(n)) return false;
  const k = key(n);
  if (knownNames().has(k) || ALLOW.has(k)) return true;
  const words = k.split(' ').filter(Boolean);
  if (words.length === 1) return true; // one word is a brand or an acronym, not a full personal name
  if (/\d/.test(n)) return true; // "QTS DC 1", "Hut 8", "Amazon DCA-50"
  if (STRONG.test(n)) return true;
  if (/\s(of|de la)\s/i.test(n) && words.length >= 3) return true; // "Bank of America", "State of Hawaii"
  if (words.length >= 3 && WEAK.test(n)) return true;
  // a 3–5 letter acronym inside a mixed-case name: "NTT Global", "AES Ohio", "DTE Vantage"
  if (n !== n.toUpperCase() && /\b[A-Z]{3,5}\b/.test(n)) return true;
  return false;
}

/**
 * Returns the organisation name to store, or null when the text could be a private person.
 * Handles the ways portals join a person to a company: "Jane Roe for Acme LLC", "Jane Roe, Acme
 * Engineers", "Acme Engineers - Jane Roe", "Jane Roe (Acme)". Only the company part is kept.
 */
export function orgOnly(raw) {
  let n = String(raw ?? '').replace(/\*\*.*?\*\*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  // "Acme LLC Jane Roe": a company suffix followed by two or three plain words is a contact name; cut it
  const tail = /^(.*?\b(?:LLC|L\.L\.C\.?|INC\.?|CORP\.?|CORPORATION|LTD\.?|LP|LLP))\s+([A-Za-z'.-]+(?:\s+[A-Za-z'.-]+){1,2})$/i.exec(n);
  if (tail && !STRONG.test(tail[2]) && !WEAK.test(tail[2])) n = tail[1];
  // "Acme Corp & Jane Roe": a company, then "&" and two plain words that are not themselves a business; keep the company
  const amp = /^(.*?\b(?:LLC|L\.L\.C\.?|INC\.?|CORP\.?|CORPORATION|LTD\.?|LP|LLP))\s*(?:&|\band\b)\s+([A-Za-z'.-]+\s+[A-Za-z'.-]+)$/i.exec(n);
  if (amp && !STRONG.test(amp[2]) && !WEAK.test(amp[2]) && !knownNames().has(key(amp[2])) && !ALLOW.has(key(amp[2]))) n = amp[1];
  // "Roe John A & Jane M", "ROE, JANE & JOHN", "Roe John E &": joint private landowners as a parcel register writes them
  if (/\s&/.test(n) && !STRONG.test(n.replace(/&/g, " ")) && !knownNames().has(key(n)) && !ALLOW.has(key(n)) && (/\b[A-Z]\b\.?\s*(&|$)/.test(n) || /&\s*$/.test(n) || /^[A-Za-z'-]+,\s+[A-Za-z'-]+\s*&\s*[A-Za-z'-]+$/.test(n) || /&\s+[A-Za-z'-]+(\s+[A-Z]\b\.?)?(\s+[A-Za-z'-]{1,3})?$/.test(n) && !/\b(sons?|associates|partners|co)\b/i.test(n) && n.split(/\s+/).length <= 7 && /\b[A-Z]\b/.test(n))) return null;
  const inParens = /\(([^)]{2,60})\)/.exec(n)?.[1]?.trim();
  const outer = n.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  // "Jane Roe for Acme LLC" / "on behalf of" / "c/o"
  const onBehalf = /^.{3,40}?\s+(?:for|on behalf of|c\/o)\s+(.{3,})$/i.exec(outer);
  if (onBehalf && passes(onBehalf[1]) && !passes(outer.slice(0, outer.length - onBehalf[1].length).replace(/\s+(for|on behalf of|c\/o)\s*$/i, ''))) return onBehalf[1].trim();
  // "Acme Engineers - Jane Roe" / "Jane Roe, Acme": keep the first part that is an organisation
  const parts = outer.split(/\s+[-\u2013\u2014]\s+|,\s+(?!inc|llc|l\.?p|ltd|l\.l\.c|co\b|corp|n\.a)/i).map((p) => p.trim()).filter(Boolean);
  // "ROE, JANE" or "Roe, Jane M": a surname, a comma and a given name is a person, even though each word alone would pass
  if (parts.length === 2 && /,/.test(outer) && /^[A-Za-z'-]{2,}$/.test(parts[0]) && /^[A-Za-z'-]{2,}(\s+[A-Za-z]\.?)?$/.test(parts[1]) && ![outer, ...parts].some((p) => knownNames().has(key(p)) || ALLOW.has(key(p)) || STRONG.test(p))) return null;
  if (parts.length > 1) {
    const everyPartOk = parts.every(passes);
    if (everyPartOk) return outer; // "Phoenix Steel Erectors - Dallas": nothing personal to remove
    const good = parts.find(passes);
    if (good) return good;
  }
  if (passes(outer)) return outer;
  if (inParens && (knownNames().has(key(inParens)) || ALLOW.has(key(inParens)) || STRONG.test(inParens))) return inParens;
  return null;
}

// Roles whose names come from a fixed list (equipment makers, utilities, agencies), never from a person field.
export const TRUSTED_ROLES = new Set(['power_oem', 'cooling_oem', 'utility', 'agency']);
