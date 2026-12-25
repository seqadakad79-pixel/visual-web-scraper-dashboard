/** JSON-file storage (no database) + in-memory state + SSE registry.
 *  All writes are atomic: write to a temp file in the same directory,
 *  then rename over the target. */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { Job, LogLine, ResultRow, Template } from '../types.js';

export const DATA_DIR =
  process.env.DATA_DIR || path.join(process.cwd(), 'data');

export const RESULTS_DIR = path.join(DATA_DIR, 'results');

function jobsPath(): string {
  return path.join(DATA_DIR, 'jobs.json');
}
function templatesPath(): string {
  return path.join(DATA_DIR, 'templates.json');
}
function seenPath(): string {
  return path.join(DATA_DIR, 'seen-urls.json');
}
function resultPath(jobId: string): string {
  return path.join(RESULTS_DIR, `${jobId}.json`);
}

export function ensureDataDir(): void {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
}

export function atomicWrite(filePath: string, contents: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, contents, 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- jobs
export type StoredJob = Job & { logs?: LogLine[] };

export const jobs = new Map<string, StoredJob>();
export const templates = new Map<string, Template>();
export const seenUrls = new Set<string>();

const MAX_SEEN = 50000;

export function loadAll(): void {
  ensureDataDir();
  const storedJobs = readJsonFile<StoredJob[]>(jobsPath(), []);
  for (const j of storedJobs) {
    // Jobs that were running when the server stopped are marked failed.
    if (j.status === 'running' || j.status === 'queued') {
      j.status = 'failed';
      j.finishedAt = j.finishedAt ?? new Date().toISOString();
      j.errors = [
        ...(j.errors ?? []),
        { url: '', message: 'Job interrupted by server restart', at: new Date().toISOString() },
      ];
    }
    jobs.set(j.id, j);
  }
  for (const t of readJsonFile<Template[]>(templatesPath(), [])) {
    templates.set(t.id, t);
  }
  for (const u of readJsonFile<string[]>(seenPath(), [])) {
    seenUrls.add(u);
  }
}

export function persistJobs(): void {
  // Persist the last 200 log lines per job inside jobs.json.
  const arr = [...jobs.values()].map((j) => ({
    ...j,
    logs: (jobLogs.get(j.id) ?? j.logs ?? []).slice(-200),
  }));
  atomicWrite(jobsPath(), JSON.stringify(arr, null, 2));
}

export function persistTemplates(): void {
  atomicWrite(templatesPath(), JSON.stringify([...templates.values()], null, 2));
}

export function persistSeen(): void {
  const arr = [...seenUrls].slice(-MAX_SEEN);
  atomicWrite(seenPath(), JSON.stringify(arr, null, 2));
}

export function addSeenUrl(url: string): void {
  seenUrls.add(url);
  if (seenUrls.size > MAX_SEEN) {
    // Drop the oldest entries (Set preserves insertion order).
    const excess = seenUrls.size - MAX_SEEN;
    let i = 0;
    for (const u of seenUrls) {
      if (i++ >= excess) break;
      seenUrls.delete(u);
    }
  }
}

// ---------------------------------------------------------------- results
export function loadResults(jobId: string): ResultRow[] {
  return readJsonFile<ResultRow[]>(resultPath(jobId), []);
}

export function saveResults(jobId: string, rows: ResultRow[]): void {
  atomicWrite(resultPath(jobId), JSON.stringify(rows, null, 2));
}

export function deleteResultsFile(jobId: string): void {
  try {
    fs.unlinkSync(resultPath(jobId));
  } catch {
    /* already gone */
  }
}

// ---------------------------------------------------------------- logs + SSE
export const jobLogs = new Map<string, LogLine[]>();
const MAX_LOG_MEMORY = 500;

export function appendLog(jobId: string, level: LogLine['level'], message: string): LogLine {
  const line: LogLine = { at: new Date().toISOString(), level, message };
  const arr = jobLogs.get(jobId) ?? [];
  arr.push(line);
  if (arr.length > MAX_LOG_MEMORY) arr.splice(0, arr.length - MAX_LOG_MEMORY);
  jobLogs.set(jobId, arr);
  broadcast(jobId, { type: 'log', log: line });
  return line;
}

export function getLogs(jobId: string): LogLine[] {
  return jobLogs.get(jobId) ?? jobs.get(jobId)?.logs ?? [];
}

// SSE client registry: jobId -> set of response objects.
const sseClients = new Map<string, Set<Response>>();

export function registerSse(jobId: string, res: Response): void {
  let set = sseClients.get(jobId);
  if (!set) {
    set = new Set();
    sseClients.set(jobId, set);
  }
  set.add(res);
}

export function unregisterSse(jobId: string, res: Response): void {
  sseClients.get(jobId)?.delete(res);
}

export function broadcast(jobId: string, payload: Record<string, unknown>): void {
  const set = sseClients.get(jobId);
  if (!set || set.size === 0) return;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of [...set]) {
    try {
      res.write(data);
    } catch {
      set.delete(res);
    }
  }
}

export function broadcastProgress(job: Job): void {
  broadcast(job.id, { type: 'progress', jobId: job.id, status: job.status, stats: job.stats });
}

// ---------------------------------------------------------------- runtime
export interface JobRuntime {
  cancelled: boolean;
  cancelReason: string | null;
  /** Crawlee crawler instance, if a run is in progress (for teardown). */
  crawler: { teardown: () => Promise<void> } | null;
  running: boolean;
}

export const runtimes = new Map<string, JobRuntime>();

export function getRuntime(jobId: string): JobRuntime {
  let rt = runtimes.get(jobId);
  if (!rt) {
    rt = { cancelled: false, cancelReason: null, crawler: null, running: false };
    runtimes.set(jobId, rt);
  }
  return rt;
}

export function newId(): string {
  return randomUUID();
}
