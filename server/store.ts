import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Job, Template } from './types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || join(root, 'data');
mkdirSync(dataDir, { recursive: true });

function read<T>(file: string, fallback: T): T {
  const p = join(dataDir, file);
  if (!existsSync(p)) return fallback;
  try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return fallback; }
}
function write(file: string, value: unknown): void {
  writeFileSync(join(dataDir, file), JSON.stringify(value, null, 2));
}

export const store = {
  templates(): Template[] { return read<Template[]>('templates.json', []); },
  saveTemplate(t: Template): Template[] {
    const all = this.templates().filter((x) => x.id !== t.id);
    all.unshift(t); write('templates.json', all); return all;
  },
  deleteTemplate(id: string): Template[] {
    const all = this.templates().filter((x) => x.id !== id);
    write('templates.json', all); return all;
  },
  history(): Job[] { return read<Job[]>('history.json', []); },
  saveJob(job: Job): void {
    const all = this.history().filter((x) => x.id !== job.id);
    all.unshift(job);
    write('history.json', all.slice(0, 100));
  },
};
