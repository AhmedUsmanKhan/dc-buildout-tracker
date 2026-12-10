// Small helpers for the spreadsheet-shaped public sources (ISO queues, planning workbooks).
import readExcel from 'read-excel-file/node';
import { isoDate } from './util.mjs';

/** Read every sheet. Returns [{ sheet, data: any[][] }]. Accepts a Buffer or a file path. */
export async function readWorkbook(input) {
  return await readExcel(input);
}

/**
 * Turn a 2D sheet into objects. The header row is the first row that contains every string in `mustHave`
 * (case-insensitive, substring). Header cells are trimmed and newlines collapsed.
 */
export function sheetObjects(rows, mustHave = []) {
  const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  let h = 0;
  if (mustHave.length) {
    h = rows.findIndex((r) => {
      const cells = r.map((c) => norm(c).toLowerCase());
      return mustHave.every((m) => cells.some((c) => c.includes(m.toLowerCase())));
    });
    if (h < 0) throw new Error(`header row not found (wanted ${mustHave.join(', ')})`);
  }
  const head = rows[h].map(norm);
  const out = [];
  for (const r of rows.slice(h + 1)) {
    if (!r || r.every((c) => c === null || c === '')) continue;
    const o = {};
    head.forEach((k, i) => {
      if (k) o[k] = r[i] ?? null;
    });
    out.push(o);
  }
  return out;
}

/** Find a value by a fuzzy column name (first header containing the fragment). */
export function col(obj, fragment) {
  const f = fragment.toLowerCase();
  const k = Object.keys(obj).find((x) => x.toLowerCase().includes(f));
  return k ? obj[k] : null;
}

/** Excel cell → ISO date. Handles Date objects, serial numbers and common strings. */
export function cellDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(+v) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  return isoDate(String(v));
}
