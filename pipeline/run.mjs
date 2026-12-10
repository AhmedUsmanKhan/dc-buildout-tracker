#!/usr/bin/env node
// Refresh runner. Usage:
//   node pipeline/run.mjs                 run every connector, then build
//   node pipeline/run.mjs --only=a,b      run some connectors, then build
//   node pipeline/run.mjs --build-only    rebuild from stored signals
//   node pipeline/run.mjs --list          list connectors
// A connector that fails keeps its last good signals, and the failure shows on the Sources page.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, STORE } from './lib/paths.mjs';
import { readJson, writeJson } from './lib/util.mjs';
import { build } from './build.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const jsonMode = !!args.json;
const emit = (ev) => {
  if (jsonMode) process.stdout.write(JSON.stringify(ev) + '\n');
  else if (ev.kind === 'log') console.log(ev.msg);
  else if (ev.kind === 'connector') console.log(`${ev.ok ? '✓' : '✗'} ${ev.id.padEnd(26)} ${String(ev.signals ?? 0).padStart(6)} signals  ${(ev.ms / 1000).toFixed(1)}s${ev.error ? '  ' + ev.error : ''}`);
  else if (ev.kind === 'start') console.log(`… ${ev.id}`);
};
const log = (msg) => emit({ kind: 'log', msg });

async function loadConnectors() {
  const dir = path.join(ROOT, 'pipeline', 'connectors');
  const out = [];
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.mjs') && !x.startsWith('_')).sort()) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    if (mod.meta && mod.run) out.push({ ...mod.meta, run: mod.run });
  }
  return out;
}

async function runConnector(c, health) {
  const t0 = Date.now();
  emit({ kind: 'start', id: c.id });
  const h = (health[c.id] ??= { id: c.id });
  Object.assign(h, { name: c.name, publisher: c.publisher ?? null, url: c.url ?? null, cadence: c.cadence ?? 'daily', geography: c.geography ?? 'US', kind: c.kind ?? null, what: c.what ?? null, license: c.license ?? null, registry: c.registry ?? [] });
  try {
    const res = await c.run({ log: (m) => log(`  [${c.id}] ${m}`) });
    const signals = res.signals ?? [];
    const ids = new Set();
    const unique = signals.filter((s) => (ids.has(s.id) ? false : ids.add(s.id)));
    if (unique.length === 0 && !c.allowEmpty) throw new Error('returned 0 signals (kept previous data)');
    let keep = unique;
    if (c.accumulate) {
      // feeds only show their latest items, so earlier ones are kept (up to keepDays) rather than dropped
      const prev = (await readJson(path.join(STORE, 'signals', `${c.id}.json`), null))?.signals ?? [];
      const cutoff = new Date(Date.now() - (c.keepDays ?? 540) * 86400e3).toISOString().slice(0, 10);
      const merged = new Map(prev.filter((s) => !s.date || s.date >= cutoff).map((s) => [s.id, s]));
      for (const s of unique) merged.set(s.id, s);
      keep = [...merged.values()];
    }
    await writeJson(path.join(STORE, 'signals', `${c.id}.json`), { fetched_at: new Date().toISOString(), signals: keep });
    Object.assign(h, { ok: true, last_run: new Date().toISOString(), last_ok: new Date().toISOString(), signals: keep.length, fresh: unique.length, ms: Date.now() - t0, error: null, note: res.note ?? null });
  } catch (e) {
    Object.assign(h, { ok: false, last_run: new Date().toISOString(), ms: Date.now() - t0, error: String(e.message ?? e).slice(0, 300) });
  }
  emit({ kind: 'connector', id: c.id, ok: h.ok, signals: h.signals, ms: h.ms, error: h.error });
}

const connectors = await loadConnectors();
if (args.list) {
  for (const c of connectors) console.log(`${c.id.padEnd(26)} ${c.cadence ?? 'daily'}  ${c.name}`);
  process.exit(0);
}

const health = (await readJson(path.join(STORE, 'health.json'), {})) ?? {};
if (!args['build-only']) {
  const only = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
  const skip = typeof args.skip === 'string' ? new Set(args.skip.split(',')) : new Set();
  const todo = connectors.filter((c) => (only ? only.has(c.id) : !skip.has(c.id)));
  log(`running ${todo.length} connector(s)`);
  const queue = [...todo];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) await runConnector(queue.shift(), health);
  });
  await Promise.all(workers);
  // forget health rows for connectors that no longer exist
  for (const id of Object.keys(health)) if (!connectors.some((c) => c.id === id)) delete health[id];
  await writeJson(path.join(STORE, 'health.json'), health, true);
}
const res = await build(log);
emit({ kind: 'done', ...res });
