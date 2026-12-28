// JSON-file collections (no native build). Swap for SQLite / DSA-Web's db by replacing this file.
import fs from 'node:fs';
import crypto from 'node:crypto';

fs.mkdirSync('data', { recursive: true });

function load<T>(file: string, d: T): T { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : d; }
function save(file: string, v: unknown) { fs.writeFileSync(file + '.tmp', JSON.stringify(v, null, 2)); fs.renameSync(file + '.tmp', file); }

export function collection<T extends { id: string }>(name: string) {
  const file = `data/${name}.json`;
  let rows: T[] = load(file, []);
  return {
    all: () => rows,
    get: (id: string) => rows.find(r => r.id === id),
    insert(v: (T extends unknown ? Omit<T, 'id'> : never) & { id?: string }) {
      const row = { ...v, id: v.id ?? crypto.randomUUID().slice(0, 8) } as unknown as T;
      rows.push(row); save(file, rows); return row;
    },
    update(id: string, patch: Partial<T>) {
      const i = rows.findIndex(r => r.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i], ...patch, id }; save(file, rows); return rows[i];
    },
    remove(id: string) { rows = rows.filter(r => r.id !== id); save(file, rows); },
    replace(next: T[]) { rows = next; save(file, rows); },
    get size() { return rows.length; },
  };
}

export function kv<T extends object>(name: string, d: T) {
  const file = `data/${name}.json`;
  let v: T = { ...d, ...load(file, {}) };
  return { get: () => v, set(next: T) { v = next; save(file, v); return v; } };
}
