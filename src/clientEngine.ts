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
  visited: number; matched: number; extracted: number; failed: string[]; rows: Row[]; logs: CrawlLog[]; error?: string;
}
export interface ClientConfig {
  seeds: string[]; urlPatterns: string[]; fields: FieldRule[];
  maxPages: number; maxDepth: number; concurrency: number; delayMs: number;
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
  { name: 'corsproxy.io', wrap: (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}` },
  { name: 'cors.eu.org', wrap: (u) => `https://cors.eu.org/${u}` },
  { name: 'AllOrigins JSON', wrap: (u) => `https://api.allorigins.win/get?url=${encodeURIComponent(u)}`, json: true },
];

export async function fetchHtml(url: string, fetchImpl: FetchImpl = fetch, timeoutMs = 15000): Promise<FetchResult> {
  const errors: string[] = [];
  for (const proxy of PROXIES) {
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
      return { html: text, via: proxy.name };
    } catch (e) {
      errors.push(`${proxy.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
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
  doc.querySelectorAll('a[href]').forEach((el) => {
    const n = normalizeUrl(el.getAttribute('href') ?? '', pageUrl);
    if (n) out.add(n);
  });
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
    visited: 0, matched: 0, extracted: 0, failed: [], rows: [], logs: [],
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
    const seedHosts = new Set(seeds.map((s) => new URL(s).host));
    const robotsCache = new Map<string, string[]>();
    const seen = new Set<string>();
    const queue: { url: string; depth: number; seed: boolean }[] = [];
    for (const s of seeds) if (!seen.has(s)) { seen.add(s); queue.push({ url: s, depth: 0, seed: true }); }
    log('info', `Browser mode crawl started: ${seeds.length} seed(s), max ${config.maxPages} pages (via CORS proxy fallbacks)`);
    emit();

    let active = 0;
    const workers = Math.max(1, Math.min(10, config.concurrency || 3));

    const processOne = async (item: { url: string; depth: number; seed: boolean }) => {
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
      const isMatch = matchesUrl(item.url, config.urlPatterns);
      if (isMatch && (!item.seed || config.includeSeeds)) {
        job.matched++;
        job.rows.push(extractRowClient(html, item.url, config.fields));
        job.extracted++;
        log('info', `Extracted via ${via}`, item.url);
      } else {
        log('info', `Visited via ${via}`, item.url);
      }
      if (item.depth < config.maxDepth) {
        for (const link of discoverLinksClient(html, item.url)) {
          if (seen.has(link)) continue;
          if (config.sameHostOnly && !seedHosts.has(new URL(link).host)) continue;
          seen.add(link);
          queue.push({ url: link, depth: item.depth + 1, seed: false });
        }
      }
      emit();
    };

    await new Promise<void>((resolve) => {
      const pump = () => {
        if (stopped) { if (active === 0) resolve(); return; }
        while (active < workers && queue.length && job.visited + active < config.maxPages) {
          const item = queue.shift()!;
          active++;
          (async () => {
            try { await processOne(item); }
            catch (e) {
              job.visited++;
              job.failed.push(item.url);
              log('error', e instanceof Error ? e.message : String(e), item.url);
              emit();
            } finally {
              if (config.delayMs > 0) await sleep(config.delayMs);
              active--; pump();
            }
          })();
        }
        if (active === 0 && (!queue.length || job.visited >= config.maxPages)) resolve();
      };
      pump();
    });

    job.status = stopped ? 'stopped' : 'done';
    log('info', `Crawl ${job.status}: visited ${job.visited}, extracted ${job.extracted}, failed ${job.failed.length}`);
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
