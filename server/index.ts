import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCrawl } from './crawler.js';
import { extractRow, normalizeUrl } from './extractor.js';
import { store } from './store.js';
import type { CrawlConfig, Job, Template } from './types.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const jobs = new Map<string, Job>();
const stopFlags = new Map<string, boolean>();
const listeners = new Map<string, Set<express.Response>>();

function emit(job: Job) {
  const payload = `data: ${JSON.stringify({ ...job, rows: job.rows.slice(-200) })}\n\n`;
  listeners.get(job.id)?.forEach((res) => res.write(payload));
}

function validateConfig(body: unknown): CrawlConfig {
  const b = body as Partial<CrawlConfig>;
  if (!Array.isArray(b.seeds) || !b.seeds.length) throw new Error('seeds[] required');
  if (!Array.isArray(b.fields) || !b.fields.length) throw new Error('fields[] required');
  return {
    seeds: b.seeds.map(String),
    urlPatterns: Array.isArray(b.urlPatterns) ? b.urlPatterns.map(String) : [],
    fields: b.fields,
    mode: b.mode === 'playwright' ? 'playwright' : 'cheerio',
    maxPages: Math.min(100000, Math.max(1, Number(b.maxPages) || 500)),
    maxDepth: Math.min(20, Math.max(0, Number(b.maxDepth ?? 3))),
    concurrency: Math.min(50, Math.max(1, Number(b.concurrency) || 5)),
    delayMs: Math.min(60000, Math.max(0, Number(b.delayMs) || 0)),
    sameHostOnly: b.sameHostOnly !== false,
    respectRobots: b.respectRobots !== false,
    includeSeeds: b.includeSeeds !== false,
    userAgent: b.userAgent ? String(b.userAgent) : undefined,
  };
}

async function startJob(config: CrawlConfig): Promise<Job> {
  const job: Job = {
    id: randomUUID(), status: 'running', createdAt: new Date().toISOString(),
    config, visited: 0, matched: 0, extracted: 0, failed: [], rows: [], logs: [],
  };
  jobs.set(job.id, job); stopFlags.set(job.id, false);
  void (async () => {
    try {
      await runCrawl(job, emit, () => stopFlags.get(job.id) === true);
      job.status = stopFlags.get(job.id) ? 'stopped' : 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = e instanceof Error ? e.message : String(e);
      job.logs.push({ at: new Date().toISOString(), level: 'error', message: job.error });
    } finally {
      job.finishedAt = new Date().toISOString();
      store.saveJob(job); emit(job);
    }
  })();
  return job;
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'visual-web-scraper-dashboard', time: new Date().toISOString() }));

/** Preview extraction on a single URL without crawling. */
app.post('/api/preview', async (req, res) => {
  try {
    const url = normalizeUrl(String(req.body?.url || ''));
    if (!url) return res.status(400).json({ error: 'Valid url required' });
    const fields = Array.isArray(req.body?.fields) ? req.body.fields : [];
    const resp = await fetch(url, { headers: { 'user-agent': 'VisualWebScraper/1.0 (+respect-robots)' }, redirect: 'follow' });
    if (!resp.ok) return res.status(502).json({ error: `Fetch failed: HTTP ${resp.status}` });
    const html = await resp.text();
    res.json({ url: resp.url || url, row: extractRow(html, resp.url || url, fields) });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : String(e) }); }
});

app.post('/api/jobs', async (req, res) => {
  try { const job = await startJob(validateConfig(req.body)); res.status(201).json(job); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

app.get('/api/jobs', (_req, res) => {
  const live = [...jobs.values()];
  const hist = store.history().filter((h) => !jobs.has(h.id));
  res.json([...live, ...hist].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id) || store.history().find((h) => h.id === req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json(job);
});

app.post('/api/jobs/:id/stop', (req, res) => {
  if (!jobs.has(req.params.id)) return res.status(404).json({ error: 'Job not found' });
  stopFlags.set(req.params.id, true);
  res.json({ ok: true });
});

/** Retry only the failed URLs of a previous job as a new job. */
app.post('/api/jobs/:id/retry', async (req, res) => {
  const prev = jobs.get(req.params.id) || store.history().find((h) => h.id === req.params.id);
  if (!prev) return res.status(404).json({ error: 'Job not found' });
  if (!prev.failed.length) return res.status(400).json({ error: 'No failed URLs to retry' });
  const job = await startJob({ ...prev.config, seeds: prev.failed, maxDepth: 0, includeSeeds: true });
  res.status(201).json(job);
});

app.get('/api/jobs/:id/events', (req, res) => {
  const job = jobs.get(req.params.id);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  if (job) res.write(`data: ${JSON.stringify(job)}\n\n`);
  if (!listeners.has(req.params.id)) listeners.set(req.params.id, new Set());
  listeners.get(req.params.id)!.add(res);
  req.on('close', () => listeners.get(req.params.id)?.delete(res));
});

app.get('/api/templates', (_req, res) => res.json(store.templates()));
app.post('/api/templates', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name || !req.body?.config) return res.status(400).json({ error: 'name and config required' });
  const t: Template = {
    id: String(req.body.id || randomUUID()), name,
    createdAt: new Date().toISOString(), config: req.body.config,
  };
  res.status(201).json(store.saveTemplate(t));
});
app.delete('/api/templates/:id', (req, res) => res.json(store.deleteTemplate(req.params.id)));

// Serve built frontend when present (production single-server deploy).
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(join(dist, 'index.html'));
  });
}

const port = Number(process.env.PORT) || 8787;
app.listen(port, () => console.log(`Visual Web Scraper API listening on http://localhost:${port}`));
