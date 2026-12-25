/** Crawl orchestration with Crawlee (CheerioCrawler / PlaywrightCrawler).
 *
 *  - 'cheerio'  -> CheerioCrawler (plain HTTP + Cheerio)
 *  - 'playwright' -> PlaywrightCrawler (headless Chromium; a missing
 *    browser binary fails the job gracefully with a clear error, it
 *    never crashes the server)
 *  - 'auto'     -> Cheerio first; a detail page that yields no title and
 *    no videoUrl AND whose job has any jsvar field is retried once with
 *    a one-off Playwright launch, and the fallback is logged.
 */

import * as cheerio from 'cheerio';
import { CheerioCrawler, PlaywrightCrawler } from 'crawlee';
import { chromium } from 'playwright';
import type { Job, ResultRow } from '../types.js';
import {
  addSeenUrl,
  appendLog,
  broadcast,
  broadcastProgress,
  getRuntime,
  jobs,
  loadResults,
  newId,
  persistJobs,
  persistSeen,
  saveResults,
  seenUrls,
} from './store.js';
import { extractFields } from './extractor.js';
import { isDetailPage, matchesPattern, normalizeUrl, resolveUrl } from '../utils/urls.js';
import { RobotsChecker } from '../utils/robots.js';

function shortErrorMessage(err: unknown, request: unknown): string {
  const raw =
    (err instanceof Error ? err.message : typeof err === 'string' ? err : '') ||
    (Array.isArray((request as { errorMessages?: unknown[] })?.errorMessages)
      ? String((request as { errorMessages: unknown[] }).errorMessages[0] ?? '')
      : '') ||
    'Request failed';
  // Keep only the first line and cap the length (Crawlee errorMessages
  // can contain full stack traces repeated per retry).
  const firstLine = raw.split('\n')[0].trim();
  const code =
    err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const withCode =
    code && !firstLine.includes(code) ? `${firstLine} (${code})` : firstLine;
  return withCode.slice(0, 500) || 'Request failed';
}

const PLAYWRIGHT_MISSING_BROWSER = /Executable doesn't exist|browser has not been downloaded|playwright install/i;


function jobErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (PLAYWRIGHT_MISSING_BROWSER.test(msg)) {
    return (
      'Playwright browser binary is missing on this server. ' +
      'Run `npx playwright install chromium` on the host, then retry the job. ' +
      `Underlying error: ${msg}`
    );
  }
  return msg;
}

function dedupeKey(job: Job, rowFields: Record<string, string>, url: string): string {
  const k = job.dedupe.valueKey;
  if (k === 'videoUrl') return rowFields.videoUrl ?? '';
  if (k === 'title+url') return `${rowFields.title ?? ''}|${url}`;
  return rowFields[k] ?? '';
}

interface RunState {
  job: Job;
  visited: Set<string>;
  extractedKeys: Set<string>;
  rows: ResultRow[];
  robots: RobotsChecker;
  seedHosts: Set<string>;
  rowsSinceSave: number;
}

function flushRows(state: RunState, force = false): void {
  if (force || state.rowsSinceSave >= 10) {
    saveResults(state.job.id, state.rows);
    state.rowsSinceSave = 0;
  }
}

async function handlePage(
  state: RunState,
  url: string,
  depth: number,
  rawHtml: string,
  $: cheerio.CheerioAPI,
  enqueue: (urls: string[]) => Promise<void>,
  pageEvaluate?: (expression: string) => Promise<unknown>,
): Promise<void> {
  const { job } = state;
  const rt = getRuntime(job.id);
  if (rt.cancelled) return;
  if (job.stats.visited >= job.settings.maxPages) return;

  // robots.txt
  if (job.settings.respectRobots) {
    const allowed = await state.robots.isAllowed(url);
    if (!allowed) {
      appendLog(job.id, 'info', `Skipped (robots.txt disallows): ${url}`);
      return;
    }
    const delay = await state.robots.crawlDelayMs(url);
    if (delay && delay > 0) {
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  // URL dedupe
  if (job.dedupe.skipDuplicateUrls && (seenUrls.has(url) || state.visited.has(url))) {
    job.stats.skippedDuplicates++;
    appendLog(job.id, 'info', `Skipped duplicate URL: ${url}`);
    broadcastProgress(job);
    return;
  }
  state.visited.add(url);
  job.stats.visited++;
  broadcastProgress(job);

  const isDetail = isDetailPage(url, job.includePatterns, job.excludePatterns);
  const shouldExtract = isDetail || job.settings.extractFromAllPages === true;

  if (shouldExtract) {
    let outcome = await extractFields($, rawHtml, job.fields, pageEvaluate ? { evaluate: pageEvaluate } : undefined);
    // 'auto' fallback: no title, no videoUrl, job has a jsvar field -> Playwright.
    const hasJsVar = job.fields.some((f) => f.type === 'jsvar');
    const title = outcome.fields.title ?? '';
    const videoUrl = outcome.fields.videoUrl ?? '';
    if (
      job.engine === 'auto' &&
      !pageEvaluate &&
      hasJsVar &&
      !title &&
      !videoUrl
    ) {
      appendLog(job.id, 'info', `Cheerio found nothing on ${url}; retrying with Playwright`);
      try {
        const browser = await chromium.launch({ headless: true });
        try {
          const page = await browser.newPage();
          await page.goto(url, { timeout: 30000, waitUntil: 'domcontentloaded' });
          const pwHtml = await page.content();
          const pw$ = cheerio.load(pwHtml);
          outcome = await extractFields(pw$, pwHtml, job.fields, {
            evaluate: (expr: string) => page.evaluate(expr) as Promise<unknown>,
          });
          appendLog(job.id, 'info', `Playwright fallback extracted ${url}`);
        } finally {
          await browser.close();
        }
      } catch (err) {
        appendLog(job.id, 'warn', `Playwright fallback failed for ${url}: ${jobErrorMessage(err)}`);
      }
    }

    for (const e of outcome.errors) {
      appendLog(job.id, 'warn', `${url}: ${e}`);
    }

    if (job.dedupe.skipDuplicateValues) {
      const key = dedupeKey(job, outcome.fields, url);
      if (key && state.extractedKeys.has(key)) {
        job.stats.skippedDuplicates++;
        appendLog(job.id, 'info', `Skipped duplicate value (${job.dedupe.valueKey}): ${url}`);
        broadcastProgress(job);
      } else {
        if (key) state.extractedKeys.add(key);
        pushRow(state, url, outcome.fields);
      }
    } else {
      pushRow(state, url, outcome.fields);
    }
    addSeenUrl(url);
  }

  // URL discovery (every visited page).
  if (depth < job.settings.maxDepth && job.stats.visited < job.settings.maxPages && !rt.cancelled) {
    const found: string[] = [];
    const seen = new Set<string>();
    $('a[href]').each((_i, el) => {
      const href = $(el).attr('href');
      if (!href) return;
      const resolved = resolveUrl(href, url);
      if (!resolved) return;
      if (seen.has(resolved) || state.visited.has(resolved)) return;
      seen.add(resolved);
      let host: string;
      try {
        host = new URL(resolved).hostname;
      } catch {
        return;
      }
      if (!state.seedHosts.has(host)) return; // stay on the seeded host(s)
      if (job.excludePatterns.some((p) => matchesPattern(p, resolved))) {
        return;
      }
      found.push(resolved);
    });
    // Detail-page candidates first so maxPages is spent on extractable pages.
    const detailFirst = found.sort((a, b) => {
      const da = isDetailPage(a, job.includePatterns, job.excludePatterns) ? 0 : 1;
      const db = isDetailPage(b, job.includePatterns, job.excludePatterns) ? 0 : 1;
      return da - db;
    });
    if (detailFirst.length > 0) {
      job.stats.discovered += detailFirst.length;
      broadcastProgress(job);
      await enqueue(detailFirst);
    }
  }
  flushRows(state);
}

function pushRow(state: RunState, url: string, fields: Record<string, string>): void {
  const row: ResultRow = {
    id: newId(),
    jobId: state.job.id,
    url,
    fields,
    extractedAt: new Date().toISOString(),
  };
  state.rows.push(row);
  state.rowsSinceSave++;
  state.job.stats.extracted++;
  state.job.stats.succeeded++;
  broadcastProgress(state.job);
}

/** Start (or restart) a job run in the background. Never throws. */
export async function runJob(job: Job, seedUrlsOverride?: string[]): Promise<void> {
  const rt = getRuntime(job.id);
  if (rt.running) return;
  rt.running = true;
  rt.cancelled = false;
  rt.cancelReason = null;

  const seeds = (seedUrlsOverride ?? job.seedUrls).map((u) => normalizeUrl(u));
  const state: RunState = {
    job,
    visited: new Set<string>(),
    extractedKeys: new Set<string>(),
    rows: loadResults(job.id),
    robots: new RobotsChecker(),
    seedHosts: new Set(seeds.map((s) => {
      try {
        return new URL(s).hostname;
      } catch {
        return '';
      }
    })),
    rowsSinceSave: 0,
  };
  // Seed the in-run value-dedupe set from rows already extracted.
  for (const r of state.rows) {
    const k = dedupeKey(job, r.fields, r.url);
    if (k) state.extractedKeys.add(k);
  }

  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.finishedAt = null;
  persistJobs();
  broadcastProgress(job);
  appendLog(job.id, 'info', `Job started (${job.engine} engine, ${seeds.length} seed URL(s))`);

  const maxRequestsPerMinute =
    job.settings.delayMs > 0 ? Math.max(1, Math.floor(60000 / job.settings.delayMs)) : undefined;
  const requestHandlerTimeoutSecs = Math.max(
    30,
    Math.min(300, Math.floor((job.settings.timeoutMs || 300000) / 1000)),
  );

  let crawler: { run: (urls: string[]) => Promise<unknown>; teardown: () => Promise<void> } | null = null;

  try {
    if (job.engine === 'playwright') {
      crawler = new PlaywrightCrawler({
        maxConcurrency: Math.max(1, job.settings.concurrency),
        maxRequestsPerMinute,
        maxRequestRetries: 3,
        requestHandlerTimeoutSecs,
        launchContext: { launchOptions: { headless: true } },
        async requestHandler(ctx: any) {
          const depth = Number(ctx.request.userData?.depth ?? 0);
          const page = ctx.page as {
            content: () => Promise<string>;
            evaluate: (expr: string) => Promise<unknown>;
          };
          const rawHtml = await page.content();
          const $ = cheerio.load(rawHtml);
          await handlePage(
            state,
            normalizeUrl(ctx.request.url as string),
            depth,
            rawHtml,
            $,
            async (urls: string[]) => {
              await ctx.enqueueLinks({ urls, userData: { depth: depth + 1 } });
            },
            (expr: string) => page.evaluate(expr),
          );
        },
        async failedRequestHandler(ctx: any) {
          const url = normalizeUrl(ctx.request.url as string);
          const message = shortErrorMessage(ctx.error, ctx.request);
          job.stats.failed++;
          job.errors.push({ url, message, at: new Date().toISOString() });
          appendLog(job.id, 'error', `Failed ${url}: ${message}`);
          broadcastProgress(job);
        },
      });
    } else {
      // 'cheerio' and 'auto' both start from the CheerioCrawler.
      crawler = new CheerioCrawler({
        maxConcurrency: Math.max(1, job.settings.concurrency),
        maxRequestsPerMinute,
        maxRequestRetries: 3,
        requestHandlerTimeoutSecs,
        async requestHandler(ctx: any) {
          const depth = Number(ctx.request.userData?.depth ?? 0);
          const rawHtml =
            typeof ctx.body === 'string'
              ? ctx.body
              : ctx.body
                ? Buffer.from(ctx.body as never).toString('utf8')
                : '';
          const $: cheerio.CheerioAPI = ctx.$ ?? cheerio.load(rawHtml);
          await handlePage(
            state,
            normalizeUrl(ctx.request.url as string),
            depth,
            rawHtml,
            $,
            async (urls: string[]) => {
              await ctx.enqueueLinks({ urls, userData: { depth: depth + 1 } });
            },
          );
        },
        async failedRequestHandler(ctx: any) {
          const url = normalizeUrl(ctx.request.url as string);
          const message = shortErrorMessage(ctx.error, ctx.request);
          job.stats.failed++;
          job.errors.push({ url, message, at: new Date().toISOString() });
          appendLog(job.id, 'error', `Failed ${url}: ${message}`);
          broadcastProgress(job);
        },
      });
    }

    rt.crawler = crawler as unknown as { teardown: () => Promise<void> };

    const activeCrawler = crawler;
    if (!activeCrawler) throw new Error('Crawler was not created');
    const runPromise = activeCrawler.run(seeds);
    let stopTimer: NodeJS.Timeout | undefined;
    const stopPromise = new Promise<'timeout' | 'cancelled'>((resolve) => {
      const started = Date.now();
      stopTimer = setInterval(() => {
        if (rt.cancelled) {
          resolve('cancelled');
        } else if (job.settings.timeoutMs > 0 && Date.now() - started >= job.settings.timeoutMs) {
          resolve('timeout');
        }
      }, 250);
      // Unref so the interval never keeps the process alive on its own.
      stopTimer.unref?.();
    });

    const outcome = await Promise.race([
      runPromise.then(() => 'done' as const),
      stopPromise,
    ]);
    if (stopTimer) clearInterval(stopTimer);

    if (outcome === 'timeout' || outcome === 'cancelled') {
      appendLog(job.id, 'warn', `Job ${outcome === 'timeout' ? 'timed out' : 'cancelled'}; stopping crawler`);
      try {
        await activeCrawler.teardown();
      } catch {
        /* crawler may already be stopped */
      }
      try {
        await runPromise;
      } catch {
        /* errors from the aborted run are already recorded per-request */
      }
      job.status = outcome === 'timeout' ? 'failed' : 'cancelled';
      if (outcome === 'timeout') {
        job.errors.push({
          url: '',
          message: `Job exceeded its timeout of ${job.settings.timeoutMs}ms`,
          at: new Date().toISOString(),
        });
      }
    } else if (job.stats.failed > 0 && job.stats.succeeded === 0 && job.stats.visited === 0) {
      job.status = 'failed';
      appendLog(job.id, 'error', `Job failed: all ${job.stats.failed} request(s) failed`);
    } else {
      job.status = 'completed';
      appendLog(job.id, 'info', `Job completed: ${job.stats.extracted} rows extracted from ${job.stats.visited} pages`);
    }
  } catch (err) {
    const message = jobErrorMessage(err);
    job.status = 'failed';
    job.errors.push({ url: '', message, at: new Date().toISOString() });
    appendLog(job.id, 'error', `Job failed: ${message}`);
  } finally {
    rt.running = false;
    rt.crawler = null;
    job.finishedAt = new Date().toISOString();
    flushRows(state, true);
    persistSeen();
    persistJobs();
    broadcastProgress(job);
    broadcast(job.id, {
      type: job.status === 'completed' ? 'done' : 'error',
      jobId: job.id,
      status: job.status,
      stats: job.stats,
      message:
        job.status === 'completed'
          ? 'Job completed'
          : job.errors[job.errors.length - 1]?.message ?? `Job ${job.status}`,
    });
  }
}
