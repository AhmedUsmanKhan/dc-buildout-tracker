#!/usr/bin/env node
// Local server: serves the built app and lets the Sources page trigger a refresh.
// Binds to localhost only. On static hosting this file is not used; the scheduled
// GitHub Action (or `npm run refresh`) updates the data instead.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, 'app', 'dist');
const DATA = path.join(ROOT, 'app', 'public', 'data');
const PORT = Number(process.env.PORT ?? 8787);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json' };

let running = null;

function send(res, file) {
  const ext = path.extname(file);
  res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  createReadStream(file).pipe(res);
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ refresh: true, running: !!running }));
    return;
  }
  if (url.pathname === '/api/refresh') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const write = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
    if (running) {
      write({ kind: 'log', msg: 'A refresh is already running; attaching to it.' });
    } else {
      const args = ['pipeline/run.mjs', '--json'];
      const only = url.searchParams.get('only');
      if (only && /^[a-z0-9_,-]+$/i.test(only)) args.push(`--only=${only}`);
      running = spawn(process.execPath, args, { cwd: ROOT });
      running.on('exit', () => (running = null));
    }
    const proc = running;
    let buf = '';
    const onData = (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.trim()) res.write(`data: ${line}\n\n`);
      }
    };
    const onErr = (chunk) => write({ kind: 'log', msg: String(chunk).trim().slice(0, 400) });
    const onExit = (code) => {
      if (code !== 0) write({ kind: 'error', msg: `refresh exited with code ${code}` });
      res.end();
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onErr);
    proc.on('exit', onExit);
    req.on('close', () => {
      proc.stdout.off('data', onData);
      proc.stderr.off('data', onErr);
      proc.off('exit', onExit);
    });
    return;
  }
  // static: fresh data straight from the pipeline output, everything else from the build
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes('..')) {
    res.writeHead(400).end();
    return;
  }
  let file = rel.startsWith('/data/') ? path.join(DATA, rel.slice(6)) : path.join(DIST, rel === '/' ? 'index.html' : rel);
  if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('The app has not been built yet. Run: npm run build');
    return;
  }
  send(res, file);
}).listen(PORT, '127.0.0.1', () => console.log(`Signal is running at http://localhost:${PORT}`));
