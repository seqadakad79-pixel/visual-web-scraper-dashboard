import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { crawlClient, previewClient, DEFAULT_BACKEND_BASE, LEGACY_BACKEND_BASES, type CrawlHandle } from './clientEngine';

type ExtractType = 'css' | 'xpath' | 'regex' | 'jsonld' | 'meta' | 'og' | 'attribute' | 'jsvar';
interface FieldRule { id: string; name: string; type: ExtractType; expression: string; attribute?: string; multiple?: boolean; separator?: string; regexGroup?: number; regexFlags?: string }
interface Row { [k: string]: string }
interface Column { key: string; label: string; visible: boolean }
interface Job { id: string; status: string; createdAt: string; visited: number; discoveryVisited?: number; matched: number; extracted: number; failed: string[]; rows: Row[]; logs: { at: string; level: string; message: string; url?: string }[]; error?: string; config?: unknown }
interface Template { id: string; name: string; config: Record<string, unknown> }

const uid = () => Math.random().toString(36).slice(2, 10);
const TYPES: ExtractType[] = ['css', 'xpath', 'regex', 'jsonld', 'meta', 'og', 'attribute', 'jsvar'];
const HINTS: Record<ExtractType, string> = {
  css: 'h1.title, .tags a', xpath: "//h1[@class='title']", regex: 'https:\\/\\/cdn\\d+\\.example\\.com\\/[^"\'\\s,]+_720p\\.mp4',
  jsonld: 'name / contentUrl / thumbnailUrl / author.name', meta: 'description', og: 'title / image / description',
  attribute: 'video source  (attribute: src)', jsvar: 'playerConfig.sources / videoData.url',
};

const DEFAULT_FIELDS: FieldRule[] = [
  { id: uid(), name: 'Title', type: 'og', expression: 'title' },
  { id: uid(), name: 'Video URL', type: 'regex', expression: 'https?:\\/\\/[^"\'\\s,]+\\.(?:mp4|m3u8)(?:\\?[^"\'\\s,]*)?', regexGroup: 0 },
  { id: uid(), name: 'Thumbnail URL', type: 'og', expression: 'image' },
  { id: uid(), name: 'Description', type: 'meta', expression: 'description' },
  { id: uid(), name: 'Tags', type: 'css', expression: '.tags a, a[rel="tag"]', multiple: true, separator: ', ' },
  { id: uid(), name: 'Model Name', type: 'css', expression: '.model a, .actor a, .pornstar a', multiple: true, separator: ', ' },
  { id: uid(), name: 'Category', type: 'css', expression: '.categories a, .category a', multiple: true, separator: ', ' },
  { id: uid(), name: 'Duration', type: 'jsonld', expression: 'duration' },
  { id: uid(), name: 'Views', type: 'css', expression: '.views, [class*="view-count"]' },
  { id: uid(), name: 'Upload Date', type: 'jsonld', expression: 'uploadDate' },
];

export default function App() {
  const [apiBase, setApiBase] = useState(() => {
    const saved = (localStorage.getItem('apiBase') || '').replace(/\/$/, '');
    // Migrate the previous default; keep any custom backend the user set.
    return !saved || LEGACY_BACKEND_BASES.includes(saved) ? DEFAULT_BACKEND_BASE : saved;
  });
  const [seeds, setSeeds] = useState('');
  const [patterns, setPatterns] = useState('/movie\n/video\n/watch');
  const [fields, setFields] = useState<FieldRule[]>(DEFAULT_FIELDS);
  const [mode, setMode] = useState<'cheerio' | 'playwright'>('cheerio');
  const [maxPages, setMaxPages] = useState(500);
  const [maxDiscoveryPages, setMaxDiscoveryPages] = useState(0); // 0 = auto (10x extracted, min 50)
  const [maxDepth, setMaxDepth] = useState(3);
  const [concurrency, setConcurrency] = useState(5);
  const [delayMs, setDelayMs] = useState(250);
  const [sameHost, setSameHost] = useState(true);
  const [robots, setRobots] = useState(true);
  const [includeSeeds, setIncludeSeeds] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [columns, setColumns] = useState<Column[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [history, setHistory] = useState<Job[]>([]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const clientRef = useRef<CrawlHandle | null>(null);
  const [runMode, setRunMode] = useState<'auto' | 'browser' | 'backend'>('auto');
  const browserMode = true;
  const backendOnly = runMode === 'backend';

  const api = (path: string) => `${apiBase.replace(/\/$/, '')}${path}`;
  const config = useMemo(() => ({
    seeds: seeds.split('\n').map((s) => s.trim()).filter(Boolean),
    urlPatterns: patterns.split('\n').map((s) => s.trim()).filter(Boolean),
    fields, mode, maxPages, maxDiscoveryPages: maxDiscoveryPages > 0 ? maxDiscoveryPages : undefined, maxDepth, concurrency, delayMs,
    sameHostOnly: sameHost, respectRobots: robots, includeSeeds, backendBase: runMode === 'browser' ? '' : apiBase, backendOnly,
  }), [seeds, patterns, fields, mode, maxPages, maxDiscoveryPages, maxDepth, concurrency, delayMs, sameHost, robots, includeSeeds, apiBase, backendOnly, runMode]);

  useEffect(() => { localStorage.setItem('apiBase', apiBase); }, [apiBase]);
  useEffect(() => {
    const keys = ['Source URL', ...fields.map((f) => f.name).filter(Boolean)];
    setColumns((prev) => keys.map((k) => prev.find((c) => c.key === k) || { key: k, label: k, visible: true }));
  }, [fields]);

  const loadMeta = async () => {
    if (browserMode) {
      try { setTemplates(JSON.parse(localStorage.getItem('scraperTemplates') || '[]')); } catch { setTemplates([]); }
      try { setHistory(JSON.parse(localStorage.getItem('scraperHistory') || '[]')); } catch { setHistory([]); }
      return;
    }
    try {
      const [t, h] = await Promise.all([fetch(api('/api/templates')), fetch(api('/api/jobs'))]);
      if (t.ok) setTemplates(await t.json());
      if (h.ok) setHistory(await h.json());
    } catch { setNotice('Backend not reachable. Set the API base URL (server must be running).'); }
  };
   useEffect(() => { void loadMeta(); /* eslint-disable-next-line */ }, [apiBase, browserMode]);

  const applyJob = (j: Job) => { setJob(j); if (j.rows?.length) setRows(j.rows); };

  const saveHistoryLocal = (j: Job) => {
    try {
      const prev = JSON.parse(localStorage.getItem('scraperHistory') || '[]') as Job[];
      const next = [{ ...j, rows: j.rows.slice(0, 200) }, ...prev].slice(0, 20);
      localStorage.setItem('scraperHistory', JSON.stringify(next)); setHistory(next);
    } catch { /* storage full */ }
  };
  const startClientCrawl = (cfg = config) => {
    setBusy(true); setNotice(backendOnly ? 'Backend mode: fetching through your WordPress Scraper API backend (SSRF-protected, rate-limited).' : 'Auto mode: own WordPress backend first, then public proxy fallbacks.'); setRows([]);
    const handle = crawlClient(cfg, (j) => { setJob(j as Job); setRows(j.rows); });
    clientRef.current = handle;
    handle.done.then((j) => { setBusy(false); applyJob(j as Job); saveHistoryLocal(j as Job); });
  };
  const startCrawl = async () => {
    if (browserMode) return startClientCrawl();
    setBusy(true); setNotice(''); setRows([]);
    try {
      const r = await fetch(api('/api/jobs'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(config) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Failed to start');
      applyJob(j);
      esRef.current?.close();
      const es = new EventSource(api(`/api/jobs/${j.id}/events`));
      esRef.current = es;
      es.onmessage = (ev) => {
        const upd = JSON.parse(ev.data) as Job;
        // SSE sends last 200 rows; fetch full job when finished
        setJob(upd);
        if (upd.rows?.length) setRows((prev) => (upd.rows.length >= prev.length ? upd.rows : prev));
        if (upd.status !== 'running') {
          es.close(); setBusy(false);
          fetch(api(`/api/jobs/${j.id}`)).then((x) => x.json()).then((full) => { applyJob(full); void loadMeta(); }).catch(() => {});
        }
      };
      es.onerror = () => { /* polling fallback below */ };
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };

  const preview = async () => {
    const url = config.seeds[0];
    if (!url) return setNotice('Enter a seed URL first for preview.');
    if (browserMode) {
      setBusy(true);
      try { const j = await previewClient(url, fields, fetch, { backendBase: runMode === 'browser' ? '' : apiBase, backendOnly }); setRows([j.row]); setNotice(`Preview extracted from ${j.url} via ${j.via}`); }
      catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
      setBusy(false); return;
    }
    setBusy(true);
    try {
      const r = await fetch(api('/api/preview'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, fields }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Preview failed');
      setRows([j.row]); setNotice(`Preview extracted from ${j.url}`);
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  const stop = async () => { if (browserMode) { clientRef.current?.stop(); return; } if (job) await fetch(api(`/api/jobs/${job.id}/stop`), { method: 'POST' }); };
  const retry = async () => {
    if (!job) return;
    if (browserMode) return startClientCrawl({ ...config, seeds: job.failed, includeSeeds: true });
    const r = await fetch(api(`/api/jobs/${job.id}/retry`), { method: 'POST' });
    const j = await r.json();
    if (!r.ok) return setNotice(j.error || 'Retry failed');
    setNotice('Retry job started for failed URLs.'); applyJob(j); setBusy(true);
    const es = new EventSource(api(`/api/jobs/${j.id}/events`)); esRef.current = es;
    es.onmessage = (ev) => { const u = JSON.parse(ev.data) as Job; setJob(u); if (u.status !== 'running') { es.close(); setBusy(false); fetch(api(`/api/jobs/${j.id}`)).then((x) => x.json()).then(applyJob).catch(() => {}); } };
  };

  const saveTemplate = async () => {
    if (!templateName.trim()) return setNotice('Template name required.');
    if (browserMode) {
      const next = [...templates.filter((t) => t.name !== templateName), { id: uid(), name: templateName, config }];
      localStorage.setItem('scraperTemplates', JSON.stringify(next)); setTemplates(next); setNotice('Template saved in this browser.'); return;
    }
    const r = await fetch(api('/api/templates'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: templateName, config }) });
    if (r.ok) { setTemplates(await r.json()); setNotice('Template saved.'); } else setNotice('Template save failed (backend offline?).');
  };
  const loadTemplate = (t: Template) => {
    const c = t.config as typeof config;
    setSeeds((c.seeds || []).join('\n')); setPatterns((c.urlPatterns || []).join('\n'));
    setFields(c.fields || DEFAULT_FIELDS); setMode(c.mode || 'cheerio');
    setMaxPages(c.maxPages || 500); setMaxDiscoveryPages(c.maxDiscoveryPages || 0); setMaxDepth(c.maxDepth ?? 3); setConcurrency(c.concurrency || 5);
    setDelayMs(c.delayMs || 0); setSameHost(c.sameHostOnly !== false); setRobots(c.respectRobots !== false);
    setIncludeSeeds(!!c.includeSeeds); setNotice(`Template "${t.name}" loaded.`);
  };
  const deleteTemplate = async (id: string) => {
    if (browserMode) { const next = templates.filter((t) => t.id !== id); localStorage.setItem('scraperTemplates', JSON.stringify(next)); setTemplates(next); return; }
    const r = await fetch(api(`/api/templates/${id}`), { method: 'DELETE' });
    if (r.ok) setTemplates(await r.json());
  };

  const exportData = () => {
    const cols = columns.filter((c) => c.visible);
    return rows.map((r) => Object.fromEntries(cols.map((c) => [c.label, r[c.key] ?? ''])));
  };
  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const exportCsv = () => {
    const data = exportData(); if (!data.length) return;
    const cols = Object.keys(data[0]);
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    download(new Blob(['\ufeff' + [cols.join(','), ...data.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')], { type: 'text/csv;charset=utf-8' }), 'scrape-export.csv');
  };
  const exportJson = () => download(new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' }), 'scrape-export.json');
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(exportData());
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Scraped Data');
    XLSX.writeFile(wb, 'scrape-export.xlsx');
  };

  const moveColumn = (i: number, dir: -1 | 1) => setColumns((prev) => {
    const next = [...prev]; const j = i + dir;
    if (j < 0 || j >= next.length) return prev;
    [next[i], next[j]] = [next[j], next[i]]; return next;
  });
  const dedupeRows = () => setRows((prev) => {
    const seen = new Set<string>();
    return prev.filter((r) => { const k = (r['Video URL'] || r['Source URL'] || JSON.stringify(r)).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  });

  const progress = job ? Math.min(100, Math.round((job.extracted / Math.max(1, maxPages)) * 100)) : 0;

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800 bg-slate-900/80 sticky top-0 z-10 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-wrap gap-3 items-center justify-between">
          <div>
            <h1 className="text-2xl font-extrabold">Visual Web Scraper <span className="text-cyan-400">Dashboard</span></h1>
            <p className="text-xs text-slate-400">Crawl · discover URLs · extract with CSS / XPath / Regex / JSON-LD / Meta / OG / Attributes / JS variables · export CSV, XLSX, JSON. Respect robots.txt and site terms — only scrape sites you own or are allowed to scrape.</p>
          </div>
          <div className="w-72 grid gap-2">
            <div><label>Run mode</label>
              <select value={runMode} onChange={(e) => setRunMode(e.target.value as never)}>
                <option value="auto">Auto (own backend + fallbacks)</option>
                <option value="browser">Browser mode — no backend (CORS proxy)</option>
                <option value="backend">WordPress backend only (desipornvideo.com)</option>
              </select></div>
            <div><label>Backend API base (Auto + Backend modes)</label>
              <input value={apiBase} onChange={(e) => setApiBase(e.target.value)} placeholder="https://desipornvideo.com/wp-json/scraper/v1" /></div>
            <p className="text-xs text-emerald-300">{backendOnly ? '● WordPress backend mode — fetch proxy on desipornvideo.com with SSRF protection + rate limit. Requires the Scraper API plugin active; Backend mode has no fallback.' : runMode === 'browser' ? '● Browser mode — public CORS proxies only, own backend skipped. Do not scrape private/logged-in pages.' : '● Auto mode — own WordPress backend (desipornvideo.com) first, public fallbacks after. Do not scrape private/logged-in pages.'}</p>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 grid gap-6">
        {notice && <div className="card !py-3 text-sm text-amber-300 border-amber-800">{notice}</div>}

        <section className="grid lg:grid-cols-2 gap-6">
          <div className="card grid gap-4">
            <h2 className="font-bold text-lg">1 · Websites & URL discovery</h2>
            <div><label>Seed URLs (one per line — multiple websites supported)</label>
              <textarea rows={4} value={seeds} onChange={(e) => setSeeds(e.target.value)} placeholder={'https://example.com\nhttps://another-site.com/category'} /></div>
            <div><label>URL patterns to extract (one per line: /movie, /video, /watch or any Regex)</label>
              <textarea rows={4} value={patterns} onChange={(e) => setPatterns(e.target.value)} /></div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div><label>Engine</label><select value={mode} onChange={(e) => setMode(e.target.value as never)}>
                <option value="cheerio">Cheerio (fast)</option><option value="playwright">Playwright (JS pages, backend only)</option></select></div>
              <div><label>Max extracted pages (matched only)</label><input type="number" value={maxPages} onChange={(e) => setMaxPages(+e.target.value)} /></div>
              <div><label>Discovery budget (0 = auto)</label><input type="number" value={maxDiscoveryPages} onChange={(e) => setMaxDiscoveryPages(+e.target.value)} /></div>
              <div><label>Max depth</label><input type="number" value={maxDepth} onChange={(e) => setMaxDepth(+e.target.value)} /></div>
              <div><label>Concurrency</label><input type="number" value={concurrency} onChange={(e) => setConcurrency(+e.target.value)} /></div>
              <div><label>Delay ms / page</label><input type="number" value={delayMs} onChange={(e) => setDelayMs(+e.target.value)} /></div>
              <label className="flex items-center gap-2 normal-case text-sm pt-5"><input type="checkbox" className="!w-auto" checked={sameHost} onChange={(e) => setSameHost(e.target.checked)} /> Same host only</label>
              <label className="flex items-center gap-2 normal-case text-sm pt-5"><input type="checkbox" className="!w-auto" checked={robots} onChange={(e) => setRobots(e.target.checked)} /> Respect robots.txt</label>
              <label className="flex items-center gap-2 normal-case text-sm pt-5"><input type="checkbox" className="!w-auto" checked={includeSeeds} onChange={(e) => setIncludeSeeds(e.target.checked)} /> Extract seed pages too</label>
            </div>
            <div className="flex flex-wrap gap-3">
              <button className="btn btn-primary" disabled={busy} onClick={startCrawl}>▶ Start crawl</button>
              <button className="btn btn-ghost" disabled={busy} onClick={preview}>Preview first seed</button>
              <button className="btn btn-danger" disabled={!busy} onClick={stop}>Stop</button>
              <button className="btn btn-ghost" disabled={!job?.failed?.length} onClick={retry}>Retry failed ({job?.failed?.length || 0})</button>
            </div>
            {job && (
              <div className="grid gap-2 text-sm">
                <div className="flex justify-between"><span>Status: <b className="text-cyan-300">{job.status}</b></span>
                  <span>Visited {job.visited} · Discovery {job.discoveryVisited || 0} · Matched {job.matched} · Extracted {job.extracted} · Failed {job.failed.length}</span></div>
                <div className="h-3 bg-slate-800 rounded-full overflow-hidden"><div className="h-full bg-cyan-400 transition-all" style={{ width: `${job.status === 'running' ? progress : 100}%` }} /></div>
                {job.error && <p className="text-rose-400">{job.error}</p>}
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 h-44 overflow-auto font-mono text-xs">
                  {job.logs.slice(-200).map((l, i) => (
                    <div key={i} className={l.level === 'error' ? 'text-rose-400' : l.level === 'warn' ? 'text-amber-300' : 'text-slate-300'}>
                      [{new Date(l.at).toLocaleTimeString()}] {l.message} {l.url || ''}
                    </div>))}
                </div>
              </div>
            )}
          </div>

          <div className="card grid gap-4 content-start">
            <h2 className="font-bold text-lg">Templates</h2>
            <div className="flex gap-2">
              <input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Template name (per website)" />
              <button className="btn btn-primary shrink-0" onClick={saveTemplate}>Save template</button>
            </div>
            <div className="grid gap-2">
              {templates.length === 0 && <p className="text-sm text-slate-400">No saved templates yet.</p>}
              {templates.map((t) => (
                <div key={t.id} className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3 py-2">
                  <span className="font-semibold text-sm">{t.name}</span>
                  <span className="flex gap-2">
                    <button className="btn btn-ghost !py-1" onClick={() => loadTemplate(t)}>Load</button>
                    <button className="btn btn-danger !py-1" onClick={() => deleteTemplate(t.id)}>Delete</button>
                  </span>
                </div>))}
            </div>
            <h2 className="font-bold text-lg pt-2">Crawl history</h2>
            <div className="grid gap-2 max-h-64 overflow-auto">
              {history.length === 0 && <p className="text-sm text-slate-400">No previous crawls.</p>}
              {history.map((h) => (
                <button key={h.id} className="text-left bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm hover:border-cyan-600"
                  onClick={() => { applyJob(h); setNotice(`Loaded history job from ${new Date(h.createdAt).toLocaleString()}`); }}>
                  {new Date(h.createdAt).toLocaleString()} — {h.status} · visited {h.visited} · extracted {h.extracted} · failed {h.failed?.length || 0}
                </button>))}
            </div>
          </div>
        </section>

        <section className="card grid gap-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <h2 className="font-bold text-lg">2 · Extraction fields (unlimited, editable — no code change)</h2>
            <button className="btn btn-primary" onClick={() => setFields([...fields, { id: uid(), name: `Custom Field ${fields.length + 1}`, type: 'css', expression: '', multiple: true, separator: ', ' }])}>+ Add field</button>
          </div>
          <div className="grid gap-3">
            {fields.map((f, i) => (
              <div key={f.id} className="grid md:grid-cols-[180px_130px_1fr_120px_auto] gap-2 items-end bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div><label>Field name</label><input value={f.name} onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></div>
                <div><label>Method</label><select value={f.type} onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, type: e.target.value as ExtractType } : x))}>
                  {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
                <div><label>Selector / pattern</label><input value={f.expression} placeholder={HINTS[f.type]}
                  onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, expression: e.target.value } : x))} /></div>
                <div><label>Attribute</label><input value={f.attribute || ''} placeholder="src / href / content"
                  onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, attribute: e.target.value } : x))} /></div>
                <div className="flex items-center gap-2 pb-1">
                  <label className="flex items-center gap-1 normal-case"><input type="checkbox" className="!w-auto" checked={!!f.multiple}
                    onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, multiple: e.target.checked } : x))} /> Multi</label>
                  <input className="!w-16" value={f.separator ?? ', '} title="Separator for multiple values"
                    onChange={(e) => setFields(fields.map((x, j) => j === i ? { ...x, separator: e.target.value } : x))} />
                  <button className="btn btn-danger !px-3" onClick={() => setFields(fields.filter((_, j) => j !== i))}>✕</button>
                </div>
              </div>))}
          </div>
          <p className="text-xs text-slate-400">Multiple values (Tags, Models, Categories, Actors, Images…) are de-duplicated and combined into one CSV field using the separator. Regex example: <code className="text-cyan-300">https:\/\/cdn\d+\.servisehost\.com\/[^"'\s,]+_720p\.mp4</code></p>
        </section>

        <section className="card grid gap-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <h2 className="font-bold text-lg">3 · Preview, edit & export ({rows.length} rows)</h2>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost" onClick={dedupeRows}>Remove duplicates</button>
              <button className="btn btn-primary" disabled={!rows.length} onClick={exportCsv}>Export CSV</button>
              <button className="btn btn-primary" disabled={!rows.length} onClick={exportXlsx}>Export XLSX</button>
              <button className="btn btn-primary" disabled={!rows.length} onClick={exportJson}>Export JSON</button>
            </div>
          </div>

          <div className="grid gap-2">
            <label>Export columns — choose, rename, reorder, hide</label>
            <div className="flex flex-wrap gap-2">
              {columns.map((c, i) => (
                <span key={c.key} className={`flex items-center gap-1 rounded-lg border px-2 py-1 ${c.visible ? 'border-cyan-700 bg-slate-950' : 'border-slate-800 opacity-50'}`}>
                  <input type="checkbox" className="!w-auto" checked={c.visible}
                    onChange={(e) => setColumns(columns.map((x, j) => j === i ? { ...x, visible: e.target.checked } : x))} />
                  <input className="!w-32 !border-0 !bg-transparent !px-1 !py-0" value={c.label}
                    onChange={(e) => setColumns(columns.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
                  <button onClick={() => moveColumn(i, -1)}>←</button><button onClick={() => moveColumn(i, 1)}>→</button>
                </span>))}
            </div>
          </div>

          <div className="overflow-auto border border-slate-800 rounded-xl max-h-[560px]">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-950 sticky top-0">
                <tr>{columns.filter((c) => c.visible).map((c) => <th key={c.key} className="text-left px-3 py-2 whitespace-nowrap">{c.label}</th>)}
                  <th className="px-3 py-2" /></tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td className="px-3 py-6 text-slate-400" colSpan={columns.length + 1}>No data yet — run a crawl or preview.</td></tr>}
                {rows.map((r, ri) => (
                  <tr key={ri} className="border-t border-slate-800">
                    {columns.filter((c) => c.visible).map((c) => (
                      <td key={c.key} className="px-2 py-1 min-w-44">
                        <input className="!border-0 !bg-transparent" value={r[c.key] ?? ''}
                          onChange={(e) => setRows(rows.map((x, j) => j === ri ? { ...x, [c.key]: e.target.value } : x))} />
                      </td>))}
                    <td className="px-2"><button className="btn btn-danger !px-2 !py-1" onClick={() => setRows(rows.filter((_, j) => j !== ri))}>✕</button></td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
