import { CheerioCrawler, PlaywrightCrawler, log as crawleeLog } from 'crawlee';
import { discoverLinks, extractRow, matchesUrl, normalizeUrl } from './extractor.js';
import type { CrawlConfig, Job } from './types.js';

crawleeLog.setLevel(crawleeLog.LEVELS.OFF);

export type Emit = (job: Job) => void;

function pushLog(job: Job, level: Job['logs'][number]['level'], message: string, url?: string) {
  job.logs.push({ at: new Date().toISOString(), level, message, url });
  if (job.logs.length > 1000) job.logs.splice(0, job.logs.length - 1000);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runCrawl(job: Job, emit: Emit, shouldStop: () => boolean): Promise<void> {
  const cfg: CrawlConfig = job.config;
  const seeds = [...new Set(cfg.seeds.map((s) => normalizeUrl(s.trim())).filter(Boolean) as string[])];
  if (!seeds.length) throw new Error('No valid seed URL');
  const seedHosts = new Set(seeds.map((s) => new URL(s).hostname));
  const seen = new Set<string>();
  const rowKeys = new Set<string>();

  const handlePage = async (url: string, html: string, depth: number, enqueue: (urls: string[]) => Promise<void>) => {
    if (shouldStop()) return;
    job.visited++;
    const isSeed = seeds.includes(url);
    const matched = matchesUrl(url, cfg.urlPatterns) && (!isSeed || cfg.includeSeeds);
    if (matched) {
      job.matched++;
      const row = extractRow(html, url, cfg.fields);
      const key = (row['Video URL'] || row['Source URL']).toLowerCase();
      if (!rowKeys.has(key)) { rowKeys.add(key); job.rows.push(row); job.extracted++; }
      pushLog(job, 'info', `Extracted (${job.extracted})`, url);
    }
    if (depth < cfg.maxDepth) {
      const links = discoverLinks(html, url).filter((l) => {
        if (seen.has(l)) return false;
        if (cfg.sameHostOnly && !seedHosts.has(new URL(l).hostname)) return false;
        return true;
      });
      links.forEach((l) => seen.add(l));
      if (links.length) await enqueue(links);
    }
    emit(job);
  };

  const common = {
    maxRequestsPerCrawl: Math.max(1, cfg.maxPages),
    maxConcurrency: Math.max(1, Math.min(50, cfg.concurrency || 5)),
    maxRequestRetries: 2,
    requestHandlerTimeoutSecs: 60,
    navigationTimeoutSecs: 45,
    respectRobotsTxtFile: cfg.respectRobots,
    preNavigationHooks: [async () => { if (cfg.delayMs > 0) await sleep(cfg.delayMs); }],
    failedRequestHandler: async ({ request }: { request: { url: string } }, error: Error) => {
      if (!job.failed.includes(request.url)) job.failed.push(request.url);
      pushLog(job, 'error', `Failed: ${error.message}`, request.url);
      emit(job);
    },
  };

  seeds.forEach((s) => seen.add(s));
  const startRequests = seeds.map((url) => ({ url, userData: { depth: 0 } }));

  if (cfg.mode === 'playwright') {
    const crawler = new PlaywrightCrawler({
      ...common,
      launchContext: { launchOptions: { headless: true } },
      requestHandler: async ({ request, page, enqueueLinks }) => {
        if (shouldStop()) return;
        await page.waitForLoadState('domcontentloaded').catch(() => {});
        const html = await page.content();
        const depth = Number(request.userData.depth ?? 0);
        await handlePage(request.loadedUrl || request.url, html, depth, async (urls) => {
          await enqueueLinks({ urls, userData: { depth: depth + 1 } });
        });
      },
    });
    await crawler.run(startRequests);
  } else {
    const crawler = new CheerioCrawler({
      ...common,
      additionalMimeTypes: ['text/html', 'application/xhtml+xml'],
      requestHandler: async ({ request, body, enqueueLinks }) => {
        if (shouldStop()) return;
        const html = typeof body === 'string' ? body : body.toString('utf8');
        const depth = Number(request.userData.depth ?? 0);
        await handlePage(request.loadedUrl || request.url, html, depth, async (urls) => {
          await enqueueLinks({ urls, userData: { depth: depth + 1 } });
        });
      },
    });
    await crawler.run(startRequests);
  }
  pushLog(job, 'info', `Crawl finished. Visited ${job.visited}, extracted ${job.extracted}, failed ${job.failed.length}.`);
}
