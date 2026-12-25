import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { stringify } from 'csv-stringify';
import * as XLSX from 'xlsx';
import type { ExportColumn, Job } from '../types.js';
import {
  appendLog,
  broadcastProgress,
  deleteResultsFile,
  getLogs,
  getRuntime,
  jobLogs,
  jobs,
  loadResults,
  newId,
  persistJobs,
  registerSse,
  saveResults,
  unregisterSse,
} from '../services/store.js';
import { runJob } from '../services/crawler.js';

export const jobsRouter = Router();

const fieldDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(['css', 'xpath', 'regex', 'jsonld', 'meta', 'og', 'attribute', 'jsvar']),
  selector: z.string().optional(),
  attribute: z.string().optional(),
  regex: z.string().optional(),
  jsonPath: z.string().optional(),
  metaName: z.string().optional(),
  jsExpression: z.string().optional(),
  multiple: z.boolean().optional(),
  separator: z.string().optional(),
  transform: z.enum(['trim', 'lowercase', 'uppercase', 'number', 'first', 'last']).optional(),
  required: z.boolean().optional(),
  fallbackValue: z.string().optional(),
});

const dedupeSchema = z.object({
  skipDuplicateUrls: z.boolean(),
  skipDuplicateValues: z.boolean(),
  valueKey: z.string().min(1),
});

export const createJobSchema = z.object({
  name: z.string().min(1),
  seedUrls: z.array(z.string().url()).min(1),
  includePatterns: z.array(z.string()),
  excludePatterns: z.array(z.string()),
  engine: z.enum(['cheerio', 'playwright', 'auto']),
  maxPages: z.number().int().min(1),
  maxDepth: z.number().int().min(0),
  concurrency: z.number().int().min(1),
  delayMs: z.number().int().min(0),
  respectRobots: z.boolean(),
  timeoutMs: z.number().int().min(1000),
  extractFromAllPages: z.boolean().optional(),
  fields: z.array(fieldDefSchema),
  dedupe: dedupeSchema,
});

function parseBody<T>(schema: z.ZodType<T>, req: Request, res: Response): T | null {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
    return null;
  }
  return parsed.data;
}

function getJob(req: Request, res: Response): Job | null {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return null;
  }
  return job;
}

function publicJob(job: Job): Job {
  return job;
}

// ------------------------------------------------------------ create / list
jobsRouter.post('/', (req, res) => {
  const body = parseBody(createJobSchema, req, res);
  if (!body) return;
  const now = new Date().toISOString();
  const job: Job = {
    id: newId(),
    name: body.name,
    status: 'queued',
    seedUrls: body.seedUrls,
    includePatterns: body.includePatterns,
    excludePatterns: body.excludePatterns,
    engine: body.engine,
    settings: {
      maxPages: body.maxPages,
      maxDepth: body.maxDepth,
      concurrency: body.concurrency,
      delayMs: body.delayMs,
      respectRobots: body.respectRobots,
      timeoutMs: body.timeoutMs,
      extractFromAllPages: body.extractFromAllPages ?? false,
    },
    fields: body.fields,
    dedupe: body.dedupe,
    stats: { discovered: 0, visited: 0, succeeded: 0, failed: 0, skippedDuplicates: 0, extracted: 0 },
    errors: [],
    createdAt: now,
    startedAt: null,
    finishedAt: null,
  };
  jobs.set(job.id, job);
  persistJobs();
  appendLog(job.id, 'info', `Job created: ${job.name}`);
  // Run in the background; the client follows progress over SSE.
  void runJob(job).catch((err: unknown) => {
    appendLog(job.id, 'error', `Job crashed: ${err instanceof Error ? err.message : String(err)}`);
  });
  res.status(201).json({ job: publicJob(job) });
});

jobsRouter.get('/', (_req, res) => {
  const list = [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ jobs: list.map(publicJob) });
});

// ------------------------------------------------------------ SSE stream
// NOTE: must be registered before GET /:id so "/:id/stream" is not
// captured by the generic job route (Express matches in order anyway,
// but this keeps the intent explicit).
jobsRouter.get('/:id/stream', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const send = (payload: Record<string, unknown>): void => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  // Initial progress snapshot + replay of recent log lines.
  send({ type: 'progress', jobId: job.id, status: job.status, stats: job.stats });
  for (const line of getLogs(job.id).slice(-200)) {
    send({ type: 'log', log: line });
  }
  registerSse(job.id, res);
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 15000);
  heartbeat.unref?.();
  req.on('close', () => {
    clearInterval(heartbeat);
    unregisterSse(job.id, res);
  });
});

// ------------------------------------------------------------ single job
jobsRouter.get('/:id', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  res.json({ job: publicJob(job), stats: job.stats, logs: getLogs(job.id) });
});

jobsRouter.delete('/:id', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const rt = getRuntime(job.id);
  if (rt.running) {
    rt.cancelled = true;
    rt.cancelReason = 'deleted';
    void rt.crawler?.teardown().catch(() => undefined);
  }
  jobs.delete(job.id);
  jobLogs.delete(job.id);
  deleteResultsFile(job.id);
  persistJobs();
  res.json({ ok: true });
});

jobsRouter.post('/:id/cancel', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const rt = getRuntime(job.id);
  if (job.status !== 'running' && job.status !== 'queued') {
    res.status(409).json({ error: `Cannot cancel a job with status "${job.status}"` });
    return;
  }
  rt.cancelled = true;
  rt.cancelReason = 'cancelled by user';
  job.status = 'cancelled';
  job.finishedAt = new Date().toISOString();
  appendLog(job.id, 'info', 'Job cancelled by user');
  persistJobs();
  broadcastProgress(job);
  void rt.crawler?.teardown().catch(() => undefined);
  res.json({ job: publicJob(job) });
});

jobsRouter.post('/:id/retry', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  if (job.status === 'running' || job.status === 'queued') {
    res.status(409).json({ error: 'Job is still running' });
    return;
  }
  const failedUrls = [...new Set(job.errors.map((e) => e.url).filter((u) => u))];
  const seeds = failedUrls.length > 0 ? failedUrls : job.seedUrls;
  job.status = 'queued';
  job.stats = { discovered: 0, visited: 0, succeeded: 0, failed: 0, skippedDuplicates: 0, extracted: 0 };
  job.errors = [];
  job.startedAt = null;
  job.finishedAt = null;
  persistJobs();
  appendLog(job.id, 'info', `Retrying job over ${seeds.length} failed URL(s)`);
  void runJob(job, seeds).catch((err: unknown) => {
    appendLog(job.id, 'error', `Retry crashed: ${err instanceof Error ? err.message : String(err)}`);
  });
  res.json({ job: publicJob(job) });
});

// ------------------------------------------------------------ results
jobsRouter.get('/:id/results', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const limit = Math.max(1, Math.min(1000, Number(req.query.limit ?? 100) || 100));
  const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
  const search = typeof req.query.search === 'string' ? req.query.search.toLowerCase() : '';
  let rows = loadResults(job.id);
  if (search) {
    rows = rows.filter((r) => {
      if (r.url.toLowerCase().includes(search)) return true;
      return Object.values(r.fields).some((v) => String(v).toLowerCase().includes(search));
    });
  }
  const total = rows.length;
  res.json({ rows: rows.slice(offset, offset + limit), total, limit, offset });
});

jobsRouter.patch('/:id/results/:rowId', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const parsed = z.object({ fields: z.record(z.string(), z.string()) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Body must be { fields: Record<string,string> }' });
    return;
  }
  const rows = loadResults(job.id);
  const row = rows.find((r) => r.id === req.params.rowId);
  if (!row) {
    res.status(404).json({ error: 'Result row not found' });
    return;
  }
  row.fields = { ...row.fields, ...parsed.data.fields };
  saveResults(job.id, rows);
  res.json({ row });
});

jobsRouter.delete('/:id/results/:rowId', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const rows = loadResults(job.id);
  const idx = rows.findIndex((r) => r.id === req.params.rowId);
  if (idx === -1) {
    res.status(404).json({ error: 'Result row not found' });
    return;
  }
  rows.splice(idx, 1);
  saveResults(job.id, rows);
  res.json({ ok: true });
});

// ------------------------------------------------------------ dedupe
jobsRouter.post('/:id/dedupe', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const rows = loadResults(job.id);
  const seen = new Set<string>();
  let removed = 0;
  const kept = rows.filter((r) => {
    const k = job.dedupe.valueKey;
    let key: string;
    if (k === 'videoUrl') key = r.fields.videoUrl ?? '';
    else if (k === 'title+url') key = `${r.fields.title ?? ''}|${r.url}`;
    else key = r.fields[k] ?? '';
    if (!key) return true; // never dedupe rows with an empty key
    if (seen.has(key)) {
      removed++;
      return false;
    }
    seen.add(key);
    return true;
  });
  if (removed > 0) saveResults(job.id, kept);
  res.json({ removed });
});

// ------------------------------------------------------------ export
const exportSchema = z.object({
  format: z.enum(['csv', 'xlsx', 'json']),
  columns: z
    .array(z.object({ field: z.string(), label: z.string(), visible: z.boolean() }))
    .min(1),
});

function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'export';
}

function columnValue(row: { url: string; fields: Record<string, string> }, field: string): string {
  if (field === 'url') return row.url;
  return row.fields[field] ?? '';
}

// Columns may reference a field by its id ("videoUrl") or by its display
// name ("Video URL") — the frontend's column manager sends names. Resolve
// both against the job's field definitions so exports are never empty.
function resolveFieldId(job: Job, field: string): string {
  if (field === 'url') return 'url';
  const byId = job.fields.find((f) => f.id === field);
  if (byId) return byId.id;
  const byName = job.fields.find((f) => f.name.toLowerCase() === field.toLowerCase());
  if (byName) return byName.id;
  return field;
}

jobsRouter.post('/:id/export', (req, res) => {
  const job = getJob(req, res);
  if (!job) return;
  const body = parseBody(exportSchema, req, res);
  if (!body) return;
  const columns: ExportColumn[] = body.columns.filter((c) => c.visible);
  if (columns.length === 0) {
    res.status(400).json({ error: 'At least one visible column is required' });
    return;
  }
  const rows = loadResults(job.id);
  const base = `${safeFilename(job.name)}-export`;
  const labels = columns.map((c) => c.label);
  // Resolve every column to the stored field id once, up front.
  const resolved = columns.map((c) => resolveFieldId(job, c.field));

  if (body.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    const stringifier = stringify({ header: true, columns: labels });
    stringifier.on('error', () => {
      try {
        res.end();
      } catch {
        /* already ended */
      }
    });
    stringifier.pipe(res);
    for (const row of rows) {
      stringifier.write(resolved.map((f) => columnValue(row, f)));
    }
    stringifier.end();
    return;
  }

  if (body.format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.json"`);
    res.write('[');
    rows.forEach((row, i) => {
      const obj: Record<string, string> = {};
      columns.forEach((c, ci) => {
        obj[c.label] = columnValue(row, resolved[ci]);
      });
      res.write((i > 0 ? ',' : '') + JSON.stringify(obj));
    });
    res.write(']');
    res.end();
    return;
  }

  // xlsx (SheetJS buffer — acceptable per contract).
  const sheetRows = rows.map((row) => {
    const obj: Record<string, string> = {};
    columns.forEach((c, ci) => {
      obj[c.label] = columnValue(row, resolved[ci]);
    });
    return obj;
  });
  const ws = XLSX.utils.json_to_sheet(sheetRows, { header: labels });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Results');
  const buf: Buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
  res.send(buf);
});
