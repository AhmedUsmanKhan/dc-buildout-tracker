#!/usr/bin/env node
// Spot-check evaluation: 20 records per connector, judged by a reviewer.
//
//   node pipeline/evals.mjs sample     pick the same 20 records per connector every time and print them
//   node pipeline/evals.mjs report     read data/evals/judgements.yaml and write EVALS.md
//
// The sample is fixed by a hash of each record's id, so a second reviewer sees the same rows.
// A record counts as correct when (1) it is about a data center project or facility, (2) the place,
// date and organisation shown match the source record, and (3) the link leads to that record or its
// publisher. Reviewer judgements live in data/evals/judgements.yaml and are never generated.
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = path.join(ROOT, 'data', 'store', 'signals');
const EVALS = path.join(ROOT, 'data', 'evals');
const N = 20;
const h = (s) => createHash('sha1').update(s).digest('hex');

async function load() {
  const out = {};
  for (const f of (await readdir(STORE)).filter((x) => x.endsWith('.json')).sort()) {
    const j = JSON.parse(await readFile(path.join(STORE, f), 'utf8'));
    out[f.replace('.json', '')] = j.signals ?? [];
  }
  return out;
}
const pick = (signals) => [...signals].sort((a, b) => h(a.id).localeCompare(h(b.id))).slice(0, N);

const mode = process.argv[2] ?? 'sample';
const all = await load();
await mkdir(EVALS, { recursive: true });

if (mode === 'sample') {
  const only = process.argv[3]?.split(',');
  const sample = {};
  for (const [src, sigs] of Object.entries(all)) {
    sample[src] = pick(sigs).map((s, i) => ({ n: i + 1, id: s.id, type: s.type, date: s.date, place: [s.city, s.county, s.state].filter(Boolean).join(', '), title: s.title, orgs: s.orgs.map((o) => `${o.role}: ${o.name}`), url: s.url }));
    if (only && !only.includes(src)) continue;
    console.log(`\n## ${src} (${sigs.length} records, ${sample[src].length} sampled)`);
    for (const r of sample[src]) console.log(`${r.n}. ${r.date ?? 'undated'} | ${r.place || 'no place'} | ${r.title.slice(0, 150)}${r.orgs.length ? ` | ${r.orgs.join('; ').slice(0, 70)}` : ''}`);
  }
  await writeFile(path.join(EVALS, 'sample.json'), JSON.stringify(sample, null, 1));
} else {
  const judged = YAML.parse(await readFile(path.join(EVALS, 'judgements.yaml'), 'utf8'));
  const sample = JSON.parse(await readFile(path.join(EVALS, 'sample.json'), 'utf8'));
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const L = ['# Evaluations', ''];
  L.push(`Reviewed ${judged.reviewed_on} by ${judged.reviewer}. Regenerate with \`node pipeline/evals.mjs report\` after editing \`data/evals/judgements.yaml\`.`);
  L.push('');
  L.push('## 1. Extraction spot checks, per connector');
  L.push('');
  L.push(`Method: ${N} records per connector (all of them where a connector has fewer), chosen by a hash of the record id so the sample is the same on every run. A record is **correct** when it is about a data center project or facility, its place, date and organisation match the source record, and its link leads to that record or its publisher. The sampled rows are in \`data/evals/sample.json\`; the judgements and the reason for every miss are in \`data/evals/judgements.yaml\`.`);
  L.push('');
  L.push('| Connector | Records | Sampled | Correct | Precision | What the misses were |');
  L.push('|---|---:|---:|---:|---:|---|');
  let tot = 0;
  let ok = 0;
  for (const [src, rows] of Object.entries(sample)) {
    const j = judged.connectors?.[src];
    if (!j) { L.push(`| ${src} | ${all[src]?.length ?? 0} | ${rows.length} | not reviewed | – | |`); continue; }
    const wrong = (j.wrong ?? []).length;
    tot += rows.length;
    ok += rows.length - wrong;
    L.push(`| ${src} | ${all[src]?.length ?? 0} | ${rows.length} | ${rows.length - wrong} | ${pct(rows.length - wrong, rows.length)} | ${String(j.note ?? '').replace(/\|/g, '/')} |`);
  }
  L.push(`| **All connectors** | ${Object.values(all).reduce((a, s) => a + s.length, 0)} | ${tot} | ${ok} | **${pct(ok, tot)}** | |`);
  L.push('');
  L.push('## 2. Completeness, measured on every record');
  L.push('');
  L.push('Counted by the script, not judged. "Exact place" means coordinates or a geocoded street address; the rest are placed at a town or county centre and drawn as approximate.');
  L.push('');
  L.push('| Connector | Records | Has a source link | Dated | Exact place | Names an organisation |');
  L.push('|---|---:|---:|---:|---:|---:|');
  for (const [src, sigs] of Object.entries(all)) {
    if (!sigs.length) continue;
    L.push(`| ${src} | ${sigs.length} | ${pct(sigs.filter((s) => /^https?:/.test(s.url ?? '')).length, sigs.length)} | ${pct(sigs.filter((s) => s.date).length, sigs.length)} | ${pct(sigs.filter((s) => s.lat !== null && s.lat !== undefined).length, sigs.length)} | ${pct(sigs.filter((s) => s.orgs.length).length, sigs.length)} |`);
  }
  L.push('');
  for (const sec of judged.sections ?? []) {
    L.push(`## ${sec.title}`, '', String(sec.body).trim(), '');
  }
  await writeFile(path.join(ROOT, 'EVALS.md'), L.join('\n'));
  console.log(`EVALS.md written: ${ok}/${tot} correct across ${Object.keys(sample).length} connectors`);
}
