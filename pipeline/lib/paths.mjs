import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA = path.join(ROOT, 'data');
export const RAW = path.join(DATA, 'raw');
export const CURATED = path.join(DATA, 'curated');
export const STORE = path.join(DATA, 'store');
export const OUT = path.join(ROOT, 'app', 'public', 'data');
export const REGISTRY = path.join(ROOT, 'sources', 'registry');
