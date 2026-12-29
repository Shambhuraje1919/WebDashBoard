// JSON-file collections (no native build). Swap for SQLite / DSA-Web's db by replacing this file.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { cloudPush } from './cloud.js';

fs.mkdirSync('data', { recursive: true });

/** Fires the collection name after every write, so open screens can refresh at once (see /api/events). */
export const changes = new EventEmitter();
changes.setMaxListeners(0);

function load<T>(file: string, d: T): T { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : d; }
function save(file: string, v: unknown) {
  const data = JSON.stringify(v, null, 2);
  fs.writeFileSync(file + '.tmp', data);
  // Windows / OneDrive can hold the file for a moment: retry, then write in place rather than crash.
  for (let i = 0; i < 5; i++) {
    try { fs.renameSync(file + '.tmp', file); return; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM' && (e as NodeJS.ErrnoException).code !== 'EBUSY') throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30); }
  }
  fs.writeFileSync(file, data);
  fs.rmSync(file + '.tmp', { force: true });
}
function saved(file: string, v: unknown) {
  save(file, v);
  cloudPush(file, JSON.stringify(v));
  changes.emit('change', file.replace(/^data\//, '').replace(/\.json$/, ''));
}

export function collection<T extends { id: string }>(name: string) {
  const file = `data/${name}.json`;
  let rows: T[] = load(file, []);
  return {
    all: () => rows,
    get: (id: string) => rows.find(r => r.id === id),
    insert(v: (T extends unknown ? Omit<T, 'id'> : never) & { id?: string }) {
      const row = { ...v, id: v.id ?? crypto.randomUUID().slice(0, 8) } as unknown as T;
      rows.push(row); saved(file, rows); return row;
    },
    update(id: string, patch: Partial<T>) {
      const i = rows.findIndex(r => r.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i], ...patch, id }; saved(file, rows); return rows[i];
    },
    remove(id: string) { rows = rows.filter(r => r.id !== id); saved(file, rows); },
    replace(next: T[]) { rows = next; saved(file, rows); },
    get size() { return rows.length; },
  };
}

export function kv<T extends object>(name: string, d: T) {
  const file = `data/${name}.json`;
  let v: T = { ...d, ...load(file, {}) };
  return { get: () => v, set(next: T) { v = next; saved(file, v); return v; } };
}
