// Browser-side crawl/extract engine for GitHub Pages (no backend needed).
// Fetches pages through public CORS proxy fallbacks, then extracts with the
// native DOM. Backend mode (Express/Crawlee/Playwright) remains available
// when a Backend API base URL is configured.

export type ExtractType = 'css' | 'xpath' | 'regex' | 'jsonld' | 'meta' | 'og' | 'attribute' | 'jsvar';
export interface FieldRule { id: string; name: string; type: ExtractType; expression: string; attribute?: string; multiple?: boolean; separator?: string; regexGroup?: number; regexFlags?: string }
export type Row = Record<string, string>;
export interface CrawlLog { at: string; level: 'info' | 'warn' | 'error'; message: string; url?: string }
export interface ClientJob {
  id: string; status: 'running' | 'done' | 'failed' | 'stopped'; createdAt: string;
  visited: number; discoveryVisited: number; matched: number; extracted: number; failed: string[]; rows: Row[]; logs: CrawlLog[]; error?: string;
}
export interface ClientConfig {
  seeds: string[]; urlPatterns: string[]; fields: FieldRule[];
  // maxPages = extraction budget (matched pages to extract). Discovery/listing
  // pages have their own separate budget and never consume it.
  maxPages: number; maxDiscoveryPages?: number; maxDepth: number; concurrency: number; delayMs: number;
  sameHostOnly: boolean; respectRobots: boolean; includeSeeds: boolean;
}

const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();
const uid = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function resolveUrl(value: string, base: string): string {
  if (!value) return value;
  if (/^(https?:|data:|blob:|mailto:|tel:)/i.test(value)) return value;
  if (/^(\/|\.\/|\.\.\/)/.test(value)) {
    try { return new URL(value, base).href; } catch { return value; }
  }
  return value;
}
function dedupe(values: string[]): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const v of values.map(clean).filter(Boolean)) {
    const k = v.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(v); }
  }
  return out;
}
export function matchesUrl(url: string, patterns: string[]): boolean {
  const list = patterns.map((p) => p.trim()).filter(Boolean);
  if (!list.length) return true;
  return list.some((p) => {
    // Plain path pattern like /video = path-segment match (/video, /video/x),
    // NOT a substring — so /tag/video-xxx and /videos do not false-match.
    // Anything with regex syntax is treated as a Regex as before.
    if (/^\/[A-Za-z0-9/_-]+$/.test(p)) {
      try {
        const path = new URL(url).pathname.toLowerCase();
        const pat = p.toLowerCase().replace(/\/+$/, '');
        return path === pat || path.startsWith(`${pat}/`);
      } catch { return false; }
    }
    try { return new RegExp(p, 'i').test(url); } catch { return url.toLowerCase().includes(p.toLowerCase()); }
  });
}
export function normalizeUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(raw, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.href;
  } catch { return null; }
}

// ---------- fetching through CORS proxies ----------
export interface FetchResult { html: string; via: string }
type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

const PROXIES: { name: string; wrap: (u: string) => string; json?: boolean }[] = [
  { name: 'direct', wrap: (u) => u },
  { name: 'AllOrigins', wrap: (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}` },
  { name: 'CodeTabs', wrap: (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}` },
  { name: 'cors.lol', wrap: (u) => `https://api.cors.lol/?url=${encodeURIComponent(u)}` },
  { name: 'corsfix', wrap: (u) => `https://proxy.corsfix.com/?${u}` },
  { name: 'cors.workers.dev', wrap: (u) => `https://test.cors.workers.dev/?${u}` },
  { name: 'corsproxy.io', wrap: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}` },
  { name: 'cors.eu.org', wrap: (u) => `https://cors.eu.org/${u}` },
  { name: 'AllOrigins JSON', wrap: (u) => `https://api.allorigins.win/get?url=${encodeURIComponent(u)}`, json: true },
];
export const PROXY_NAMES = PROXIES.map((p) => p.name);

// Remember which proxy last worked per host and try it first next time —
// public proxies are flaky per-target, so this avoids re-trying dead routes.
const preferredProxy = new Map<string, string>();

export interface FetchOptions { retries?: number; backoffMs?: number }
const TRANSIENT = /HTTP (408|425|429|5\d\d)|abort|timeout|timed out|failed to fetch|network|empty\/tiny|challenge/i;

export async function fetchHtml(
  url: string,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 15000,
  opts: FetchOptions = {},
): Promise<FetchResult> {
  const retries = Math.max(0, opts.retries ?? 2);
  const backoffMs = opts.backoffMs ?? 900;
  let host = '';
  try { host = new URL(url).host; } catch { /* keep empty */ }
  const preferred = preferredProxy.get(host);
  const ordered = preferred
    ? [...PROXIES.filter((p) => p.name === preferred), ...PROXIES.filter((p) => p.name !== preferred)]
    : PROXIES;
  const errors: string[] = [];
  let routes = ordered;
  for (let round = 0; round <= retries; round++) {
    const transientRoutes: typeof PROXIES = [];
    for (const proxy of routes) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        let text: string;
        try {
          const res = await fetchImpl(proxy.wrap(url), { signal: ctrl.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          text = await res.text();
        } finally { clearTimeout(timer); }
        if (proxy.json) {
          const parsed = JSON.parse(text) as { contents?: string };
          text = parsed.contents ?? '';
        }
        if (!text || text.length < 50 || !text.includes('<')) throw new Error('empty/tiny response');
        if (/just a moment|cf-challenge|challenge-platform|attention required/i.test(text.slice(0, 4000))) {
          throw new Error('bot challenge page');
        }
        // Some public proxies return an unrelated site's HTML (hijack/error
        // page) with HTTP 200 — reject content that clearly isn't the target.
        if (host) {
          const canon = text.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
            || text.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
          if (canon) {
            try {
              const ch = new URL(canon[1], url).host;
              if (ch !== host && !ch.endsWith(`.${host}`) && !host.endsWith(`.${ch}`)) {
                throw new Error(`proxy returned different site (${ch})`);
              }
            } catch (e) { if (e instanceof Error && e.message.startsWith('proxy returned')) throw e; }
          }
          const linkHosts = [...text.matchAll(/href=["']https?:\/\/([^/"'\s]+)/gi)].map((x) => x[1].toLowerCase());
          if (linkHosts.length >= 8 && !linkHosts.some((h) => h === host || h.endsWith(`.${host}`))) {
            const counts = new Map<string, number>();
            for (const h of linkHosts) counts.set(h, (counts.get(h) || 0) + 1);
            const top = Math.max(...counts.values());
            if (top / linkHosts.length > 0.8) throw new Error('proxy returned different site (link hosts)');
          }
        }
        if (host) preferredProxy.set(host, proxy.name);
        return { html: text, via: round > 0 ? `${proxy.name} (retry ${round})` : proxy.name };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${proxy.name}: ${msg}`);
        // Only retry routes that failed transiently (rate-limit, 5xx, abort,
        // network, empty/challenge) — a hard 401/403 route stays dead.
        if (TRANSIENT.test(msg) || (e instanceof Error && e.name === 'AbortError')) transientRoutes.push(proxy);
      }
    }
    if (round >= retries || !transientRoutes.length) break;
    routes = transientRoutes;
    // Exponential backoff with jitter between rounds (proxy rate limits).
    await sleep(backoffMs * 2 ** round + Math.random() * 400);
  }
  throw new Error(`All fetch routes failed (${errors.join('; ')})`);
}

// ---------- extraction (native DOM) ----------
function parseDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function jsonLdValues(doc: Document, path: string): string[] {
  const docs: unknown[] = [];
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((el) => {
    try { docs.push(JSON.parse(el.textContent || '')); } catch { /* malformed */ }
  });
  const parts = path.split('.').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  const walk = (node: unknown, idx: number): void => {
    if (node == null) return;
    if (idx === parts.length) {
      if (Array.isArray(node)) node.forEach((n) => walk(n, idx));
      else if (typeof node === 'object') {
        const o = node as Record<string, unknown>;
        const v = o.name ?? o.url ?? o['@id'] ?? o.contentUrl ?? o.thumbnailUrl;
        if (v != null) out.push(clean(v));
      } else out.push(clean(node));
      return;
    }
    if (Array.isArray(node)) { node.forEach((n) => walk(n, idx)); return; }
    if (typeof node === 'object') {
      const o = node as Record<string, unknown>;
      if (parts[idx] in o) walk(o[parts[idx]], idx + 1);
      for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, idx);
    }
  };
  docs.forEach((d) => walk(d, 0));
  return out;
}

function jsVarValues(html: string, expr: string): string[] {
  const [varName, ...rest] = expr.split('.');
  const name = varName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:var|let|const|window\\.|globalThis\\.)?\\s*${name}\\s*=\\s*`, 'g');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const start = m.index + m[0].length;
    const slice = html.slice(start, start + 200000);
    let value: unknown;
    const first = slice.trimStart()[0];
    if (first === '{' || first === '[') {
      let depth = 0; let inStr = ''; let esc = false; let end = -1;
      const s = slice.trimStart();
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (esc) { esc = false; continue; }
        if (c === '\\') { esc = true; continue; }
        if (inStr) { if (c === inStr) inStr = ''; continue; }
        if (c === '"' || c === "'" || c === '`') inStr = c;
        else if (c === '{' || c === '[') depth++;
        else if (c === '}' || c === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
      }
      if (end > 0) {
        const raw = s.slice(0, end);
        try { value = JSON.parse(raw); }
        catch {
          try { value = JSON.parse(raw.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/,\s*([}\]])/g, '$1')); }
          catch { value = raw; }
        }
      }
    } else {
      const sm = slice.match(/^\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|(-?\d+(?:\.\d+)?)|true|false|null)/);
      if (sm) value = sm[1] ?? sm[2] ?? sm[3] ?? sm[4] ?? sm[0].trim();
    }
    if (value === undefined) continue;
    let cur: unknown = value;
    for (const p of rest) {
      if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[p];
      else { cur = undefined; break; }
    }
    if (Array.isArray(cur)) cur.forEach((v) => out.push(clean(typeof v === 'object' ? JSON.stringify(v) : v)));
    else if (cur != null) out.push(clean(typeof cur === 'object' ? JSON.stringify(cur) : cur));
  }
  return out;
}

function xpathValues(doc: Document, expr: string, attribute?: string): string[] {
  try {
    const result = doc.evaluate(expr, doc, null, 7 /* ORDERED_NODE_SNAPSHOT_TYPE */, null);
    const out: string[] = [];
    for (let i = 0; i < result.snapshotLength; i++) {
      const node = result.snapshotItem(i) as (Node & { value?: string; getAttribute?: (a: string) => string | null }) | null;
      if (!node) continue;
      if (node.nodeType === 2) out.push(clean(node.value));
      else if (attribute && node.getAttribute) out.push(clean(node.getAttribute(attribute)));
      else out.push(clean(node.textContent));
    }
    return out;
  } catch {
    try {
      const single = doc.evaluate(expr, doc, null, 2 /* STRING_TYPE */, null);
      return single.stringValue ? [clean(single.stringValue)] : [];
    } catch { return []; }
  }
}

export function extractFieldClient(html: string, pageUrl: string, rule: FieldRule, doc?: Document): string[] {
  const d = doc ?? parseDoc(html);
  let values: string[] = [];
  const expr = (rule.expression || '').trim();
  try {
    switch (rule.type) {
      case 'css':
      case 'attribute': {
        d.querySelectorAll(expr).forEach((el) => {
          values.push(rule.attribute
            ? (rule.attribute === 'html' ? el.innerHTML : el.getAttribute(rule.attribute) ?? '')
            : el.textContent ?? '');
        });
        break;
      }
      case 'xpath': values = xpathValues(d, expr, rule.attribute); break;
      case 'regex': {
        const flags = rule.regexFlags?.includes('g') ? rule.regexFlags : `${rule.regexFlags || 'i'}g`;
        const re = new RegExp(expr, flags);
        let m: RegExpExecArray | null; let guard = 0;
        while ((m = re.exec(html)) !== null && guard++ < 5000) {
          values.push(m[rule.regexGroup ?? (m.length > 1 ? 1 : 0)] ?? m[0]);
          if (m.index === re.lastIndex) re.lastIndex++;
        }
        break;
      }
      case 'jsonld': values = jsonLdValues(d, expr); break;
      case 'meta': {
        d.querySelectorAll(`meta[name="${expr}"], meta[property="${expr}"], meta[itemprop="${expr}"]`)
          .forEach((el) => values.push(el.getAttribute('content') ?? ''));
        if (!values.length && expr.toLowerCase() === 'title') values.push(d.querySelector('title')?.textContent ?? '');
        break;
      }
      case 'og': {
        const prop = expr.startsWith('og:') || expr.startsWith('twitter:') ? expr : `og:${expr}`;
        d.querySelectorAll(`meta[property="${prop}"], meta[name="${prop}"]`)
          .forEach((el) => values.push(el.getAttribute('content') ?? ''));
        break;
      }
      case 'jsvar': values = jsVarValues(html, expr); break;
    }
  } catch { values = []; }
  values = dedupe(values.map((v) => resolveUrl(clean(v), pageUrl)));
  return rule.multiple ? values : values.slice(0, 1);
}

export function extractRowClient(html: string, pageUrl: string, fields: FieldRule[]): Row {
  const doc = parseDoc(html);
  const row: Row = { 'Source URL': pageUrl };
  for (const f of fields) {
    if (!f.name.trim()) continue;
    row[f.name] = extractFieldClient(html, pageUrl, f, doc).join(f.separator ?? ', ');
  }
  return row;
}

export function discoverLinksClient(html: string, pageUrl: string): string[] {
  const doc = parseDoc(html);
  const out = new Set<string>();
  const add = (raw: string) => {
    const n = normalizeUrl(raw.replace(/\\\//g, '/').replace(/&amp;/g, '&'), pageUrl);
    if (!n) return;
    if (/\.(css|js|mjs|png|jpe?g|gif|webp|svg|ico|mp4|m3u8|mp3|woff2?|ttf|zip|pdf|exe|dmg|msi|apk)(\?|$)/i.test(n)) return;
    out.add(n);
  };
  doc.querySelectorAll('a[href], [data-href], [data-url], [data-link]').forEach((el) => {
    add(el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-url') || el.getAttribute('data-link') || '');
  });
  // URLs embedded in inline JSON / scripts (many listing pages render cards
  // from a JSON blob instead of plain anchors).
  const urlRe = /https?:\\?\/\\?\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/g;
  let m: RegExpExecArray | null; let guard = 0;
  while ((m = urlRe.exec(html)) !== null && guard++ < 2000) add(m[0].replace(/["'<>]+$/, ''));
  const pathRe = /["'](\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]{2,})["']/g;
  guard = 0;
  while ((m = pathRe.exec(html)) !== null && guard++ < 2000) add(m[1]);
  return [...out];
}

// ---------- robots.txt (simple * agent rules) ----------
async function loadRobots(origin: string, fetchImpl: FetchImpl): Promise<string[]> {
  try {
    const { html } = await fetchHtml(`${origin}/robots.txt`, fetchImpl, 8000);
    const disallow: string[] = [];
    let applies = false;
    for (const line of html.split(/\r?\n/)) {
      const [rawKey, ...rest] = line.split(':');
      const key = rawKey.trim().toLowerCase(); const val = rest.join(':').trim();
      if (key === 'user-agent') applies = val === '*';
      else if (applies && key === 'disallow' && val) disallow.push(val);
    }
    return disallow;
  } catch { return []; }
}

// ---------- crawler ----------
export interface CrawlHandle { job: ClientJob; stop: () => void; done: Promise<ClientJob> }

export function crawlClient(
  config: ClientConfig,
  onUpdate: (job: ClientJob) => void,
  fetchImpl: FetchImpl = fetch,
): CrawlHandle {
  const job: ClientJob = {
    id: uid(), status: 'running', createdAt: new Date().toISOString(),
    visited: 0, discoveryVisited: 0, matched: 0, extracted: 0, failed: [], rows: [], logs: [],
  };
  let stopped = false;
  const log = (level: CrawlLog['level'], message: string, url?: string) => {
    job.logs.push({ at: new Date().toISOString(), level, message, url });
    if (job.logs.length > 1000) job.logs = job.logs.slice(-1000);
  };
  const emit = () => onUpdate({ ...job, rows: [...job.rows], failed: [...job.failed], logs: [...job.logs] });

  const done = (async (): Promise<ClientJob> => {
    const seeds = config.seeds.map((s) => normalizeUrl(/^https?:\/\//i.test(s) ? s : `https://${s}`)).filter(Boolean) as string[];
    if (!seeds.length) {
      job.status = 'failed'; job.error = 'No valid seed URLs.'; emit(); return job;
    }
    // Budgets: maxPages counts ONLY matched pages extracted. Discovery
    // (seed/listing/category/pagination) pages use a separate, larger
    // budget so they can never starve extraction (the old bug: a 5-page
    // crawl was eaten by /actors, /tags, /categories before any match).
    const extractBudget = Math.max(1, config.maxPages || 1);
    const discoveryBudget = Math.max(
      seeds.length,
      config.maxDiscoveryPages ?? Math.min(2000, Math.max(50, extractBudget * 10)),
    );
    const seedHosts = new Set(seeds.map((s) => new URL(s).host));
    const robotsCache = new Map<string, string[]>();
    const seen = new Set<string>();
    interface Item { url: string; depth: number; seed: boolean; extract: boolean; priority: number; seq: number }
    const queue: Item[] = [];
    let seq = 0;
    const LISTING_RE = /(\/(page|category|categories|tags?|actors?|models?|pornstars?|channels?|search|latest|popular|trending|new|top|browse)(\/|$|\?)|[?&](page|filter|sort|order)=)/i;
    const classify = (url: string, seed: boolean): { extract: boolean; priority: number } => {
      const isMatch = matchesUrl(url, config.urlPatterns);
      const extract = isMatch && (!seed || config.includeSeeds);
      // Matched pages first, then seeds, then listing/pagination pages
      // (they lead to more matches), then everything else.
      const priority = extract ? 0 : seed ? 1 : LISTING_RE.test(url) ? 2 : 3;
      return { extract, priority };
    };
    const enqueue = (url: string, depth: number, seed: boolean) => {
      if (seen.has(url)) return;
      seen.add(url);
      const { extract, priority } = classify(url, seed);
      queue.push({ url, depth, seed, extract, priority, seq: seq++ });
    };
    for (const s of seeds) enqueue(s, 0, true);
    log('info', `Browser mode crawl started: ${seeds.length} seed(s), extract up to ${extractBudget} matched page(s), discovery budget ${discoveryBudget} (matched URLs prioritized, via CORS proxy fallbacks)`);
    emit();

    let active = 0;
    let activeExtract = 0;
    let activeDiscovery = 0;
    let extractAttempted = 0;
    let discoveryAttempted = 0;
    const workers = Math.max(1, Math.min(10, config.concurrency || 3));

    const processOne = async (item: Item) => {
      if (config.respectRobots) {
        const origin = new URL(item.url).origin;
        if (!robotsCache.has(origin)) robotsCache.set(origin, await loadRobots(origin, fetchImpl));
        const path = new URL(item.url).pathname;
        if ((robotsCache.get(origin) || []).some((d) => path.startsWith(d))) {
          log('warn', 'Skipped by robots.txt', item.url); return;
        }
      }
      const { html, via } = await fetchHtml(item.url, fetchImpl);
      job.visited++;
      if (item.extract) {
        job.matched++;
        job.rows.push(extractRowClient(html, item.url, config.fields));
        job.extracted++;
        log('info', `Extracted via ${via}`, item.url);
      } else {
        job.discoveryVisited++;
        log('info', `Discovery via ${via}`, item.url);
      }
      if (item.depth < config.maxDepth && extractAttempted < extractBudget) {
        let foundMatched = 0;
        for (const link of discoverLinksClient(html, item.url)) {
          if (seen.has(link)) continue;
          if (config.sameHostOnly) {
            const h = new URL(link).host;
            const sameSite = [...seedHosts].some((sh) => h === sh || h.endsWith(`.${sh}`) || sh.endsWith(`.${h}`));
            if (!sameSite) continue;
          }
          if (/\/(wp-admin|wp-content|wp-json|wp-login|cdn-cgi)(\/|$)/i.test(new URL(link).pathname)) continue;
          if (matchesUrl(link, config.urlPatterns)) foundMatched++;
          enqueue(link, item.depth + 1, false);
        }
        if (foundMatched) log('info', `Discovered ${foundMatched} matched URL(s)`, item.url);
      }
      emit();
    };

    await new Promise<void>((resolve) => {
      // *Attempted counts pages already started (incl. in-flight), so it
      // alone is the budget check — no double-counting of active workers.
      const eligible = (item: Item) => item.extract
        ? extractAttempted < extractBudget
        : discoveryAttempted < discoveryBudget
          // No point discovering more once the extraction budget is full.
          && extractAttempted < extractBudget;
      const pump = () => {
        if (stopped) { if (active === 0) resolve(); return; }
        while (active < workers && queue.length) {
          // Highest priority first (matched > seed > listing > other),
          // then shallowest depth, then discovery order.
          queue.sort((a, b) => a.priority - b.priority || a.depth - b.depth || a.seq - b.seq);
          const idx = queue.findIndex(eligible);
          if (idx === -1) break;
          const [item] = queue.splice(idx, 1);
          active++;
          if (item.extract) { activeExtract++; extractAttempted++; }
          else { activeDiscovery++; discoveryAttempted++; }
          (async () => {
            try { await processOne(item); }
            catch (e) {
              job.visited++;
              if (!item.extract) job.discoveryVisited++;
              job.failed.push(item.url);
              log('error', e instanceof Error ? e.message : String(e), item.url);
              emit();
            } finally {
              if (config.delayMs > 0) await sleep(config.delayMs);
              active--;
              if (item.extract) activeExtract--; else activeDiscovery--;
              pump();
            }
          })();
        }
        if (active === 0 && (!queue.length || !queue.some(eligible))) resolve();
      };
      pump();
    });

    job.status = stopped ? 'stopped' : 'done';
    log('info', `Crawl ${job.status}: visited ${job.visited} (discovery ${job.discoveryVisited}), matched ${job.matched}, extracted ${job.extracted}, failed ${job.failed.length}`);
    emit();
    return job;
  })();

  return { job, stop: () => { stopped = true; }, done };
}

export async function previewClient(url: string, fields: FieldRule[], fetchImpl: FetchImpl = fetch): Promise<{ url: string; row: Row; via: string }> {
  const normalized = normalizeUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  if (!normalized) throw new Error('Invalid URL');
  const { html, via } = await fetchHtml(normalized, fetchImpl);
  return { url: normalized, row: extractRowClient(html, normalized, fields), via };
}
