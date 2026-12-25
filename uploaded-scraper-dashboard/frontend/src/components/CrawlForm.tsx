import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import type { CrawlSettings, DedupeConfig, Engine, FieldDef } from '../types';
import { DEFAULT_DEDUPE, DEFAULT_FIELDS, DEFAULT_SETTINGS, URL_PRESETS } from '../types';
import { api } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import FieldEditor from './FieldEditor';
import PatternChips from './PatternChips';
import { btnPrimary, btnSecondary, cardCls, inputCls } from '../lib/utils';

export interface CrawlDraft {
  name: string;
  description: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Engine;
  settings: CrawlSettings;
  fields: FieldDef[];
  dedupe: DedupeConfig;
}

export function emptyDraft(): CrawlDraft {
  return {
    name: '',
    description: '',
    seedUrls: [],
    includePatterns: [],
    excludePatterns: [],
    engine: 'auto',
    settings: { ...DEFAULT_SETTINGS },
    fields: structuredClone(DEFAULT_FIELDS),
    dedupe: { ...DEFAULT_DEDUPE },
  };
}

export function draftFromTemplate(t: {
  name: string;
  description: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Engine;
  settings: CrawlSettings;
  fields: FieldDef[];
  dedupe: DedupeConfig;
}): CrawlDraft {
  return {
    name: t.name,
    description: t.description ?? '',
    seedUrls: [...t.seedUrls],
    includePatterns: [...t.includePatterns],
    excludePatterns: [...t.excludePatterns],
    engine: t.engine,
    settings: { ...t.settings },
    fields: structuredClone(t.fields),
    dedupe: { ...t.dedupe },
  };
}

const ENGINE_HINTS: Record<Engine, string> = {
  cheerio: 'Fast static HTML parsing — best for server-rendered pages, no JavaScript execution.',
  playwright: 'Real browser — renders JavaScript-heavy pages, slower and heavier.',
  auto: 'Tries cheerio first and falls back to Playwright when the page needs JavaScript.',
};

export default function CrawlForm({
  initial,
  onSubmit,
  submitLabel,
  submitting = false,
  showDescription = false,
  showTestPanel = true,
  onCancel,
}: {
  initial: CrawlDraft;
  onSubmit: (draft: CrawlDraft) => void | Promise<void>;
  submitLabel: string;
  submitting?: boolean;
  showDescription?: boolean;
  showTestPanel?: boolean;
  onCancel?: () => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<CrawlDraft>(initial);
  const [testUrl, setTestUrl] = useState('');
  const [testResult, setTestResult] = useState<{
    row: Record<string, string>;
    rawHtmlSnippet?: string;
    errors: string[];
  } | null>(null);
  const [testing, setTesting] = useState(false);

  const set = <K extends keyof CrawlDraft>(key: K, value: CrawlDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setSettings = <K extends keyof CrawlSettings>(key: K, value: CrawlSettings[K]) =>
    setDraft((d) => ({ ...d, settings: { ...d.settings, [key]: value } }));
  const setDedupe = <K extends keyof DedupeConfig>(key: K, value: DedupeConfig[K]) =>
    setDraft((d) => ({ ...d, dedupe: { ...d.dedupe, [key]: value } }));

  const runTest = async () => {
    if (!testUrl.trim()) {
      toast.error('Enter a URL to test extraction against.');
      return;
    }
    if (draft.fields.length === 0) {
      toast.error('Add at least one field before testing.');
      return;
    }
    setTesting(true);
    try {
      const res = await api.testExtraction({
        url: testUrl.trim(),
        fields: draft.fields,
        engine: draft.engine,
      });
      setTestResult(res);
      if (res.errors.length > 0) toast.error(`Test finished with ${res.errors.length} error(s).`);
      else toast.success('Test extraction succeeded.');
    } catch (err) {
      toast.error(`Test failed: ${errMessage(err)}`);
    } finally {
      setTesting(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      toast.error('Give the crawl a name.');
      return;
    }
    if (draft.seedUrls.length === 0) {
      toast.error('Add at least one seed URL.');
      return;
    }
    if (draft.fields.length === 0) {
      toast.error('Add at least one field.');
      return;
    }
    void onSubmit(draft);
  };

  const num = (key: keyof CrawlSettings) => ({
    type: 'number' as const,
    min: 0,
    value: draft.settings[key] as number,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setSettings(key, Math.max(0, Number(e.target.value) || 0)),
  });

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className={cardCls}>
        <h2 className="text-lg font-semibold mb-4">Basics</h2>
        <div className="space-y-4">
          <label className="block">
            <span className="text-sm text-zinc-400">Name *</span>
            <input value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Movie site crawl" className={`${inputCls} mt-1`} />
          </label>
          {showDescription && (
            <label className="block">
              <span className="text-sm text-zinc-400">Description</span>
              <input value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="What is this template for?" className={`${inputCls} mt-1`} />
            </label>
          )}
          <label className="block">
            <span className="text-sm text-zinc-400">Seed URLs — one per line *</span>
            <textarea
              rows={4}
              value={draft.seedUrls.join('\n')}
              onChange={(e) =>
                set('seedUrls', e.target.value.split('\n').map((s) => s.trim()).filter(Boolean))
              }
              placeholder={'https://example.com/movies\nhttps://example.com/videos'}
              className={`${inputCls} mt-1 font-mono`}
            />
          </label>
          <div>
            <span className="text-sm text-zinc-400">Include patterns</span>
            <div className="mt-1">
              <PatternChips
                patterns={draft.includePatterns}
                onChange={(p) => set('includePatterns', p)}
                presets={URL_PRESETS}
                placeholder="Add include pattern, e.g. /movie or /\/watch\/\d+/"
              />
            </div>
          </div>
          <div>
            <span className="text-sm text-zinc-400">Exclude patterns</span>
            <div className="mt-1">
              <PatternChips
                patterns={draft.excludePatterns}
                onChange={(p) => set('excludePatterns', p)}
                placeholder="Add exclude pattern, e.g. /login"
              />
            </div>
          </div>
          <label className="block">
            <span className="text-sm text-zinc-400">Engine</span>
            <select value={draft.engine} onChange={(e) => set('engine', e.target.value as Engine)} className={`${inputCls} mt-1`}>
              <option value="cheerio">cheerio</option>
              <option value="playwright">playwright</option>
              <option value="auto">auto</option>
            </select>
            <span className="text-xs text-zinc-500 block mt-1">{ENGINE_HINTS[draft.engine]}</span>
          </label>
        </div>
      </div>

      <div className={cardCls}>
        <h2 className="text-lg font-semibold mb-4">Crawl settings</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          <label className="block"><span className="text-sm text-zinc-400">Max pages</span><input {...num('maxPages')} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-sm text-zinc-400">Max depth</span><input {...num('maxDepth')} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-sm text-zinc-400">Concurrency</span><input {...num('concurrency')} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-sm text-zinc-400">Delay (ms)</span><input {...num('delayMs')} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-sm text-zinc-400">Timeout (ms)</span><input {...num('timeoutMs')} className={`${inputCls} mt-1`} /></label>
        </div>
        <div className="flex flex-wrap gap-6 mt-4 text-sm text-zinc-300">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.settings.respectRobots} onChange={(e) => setSettings('respectRobots', e.target.checked)} />
            Respect robots.txt
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.settings.extractFromAllPages ?? false} onChange={(e) => setSettings('extractFromAllPages', e.target.checked)} />
            Extract from all pages (not only include-pattern matches)
          </label>
        </div>

        <h3 className="text-sm font-semibold text-zinc-200 mt-6 mb-2">Deduplication</h3>
        <div className="flex flex-wrap gap-6 text-sm text-zinc-300">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.dedupe.skipDuplicateUrls} onChange={(e) => setDedupe('skipDuplicateUrls', e.target.checked)} />
            Skip duplicate URLs
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={draft.dedupe.skipDuplicateValues} onChange={(e) => setDedupe('skipDuplicateValues', e.target.checked)} />
            Skip duplicate values
          </label>
          <label className="flex items-center gap-2">
            Value key
            <select
              value={draft.dedupe.valueKey}
              onChange={(e) => setDedupe('valueKey', e.target.value)}
              className="px-2 py-1"
            >
              <option value="videoUrl">videoUrl</option>
              <option value="title+url">title+url</option>
              {draft.fields.map((f) => (
                <option key={f.id} value={f.name}>{f.name}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className={cardCls}>
        <h2 className="text-lg font-semibold mb-1">Fields to extract</h2>
        <p className="text-xs text-zinc-500 mb-4">
          Each field extracts one value per page. Use the type-specific inputs — selector, regex, JSON-LD path, meta name or JS expression.
        </p>
        <FieldEditor fields={draft.fields} onChange={(fields) => set('fields', fields)} />
      </div>

      {showTestPanel && (
        <div className={cardCls}>
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <FlaskConical size={18} className="text-emerald-400" /> Test extraction
          </h2>
          <div className="flex gap-2">
            <input
              value={testUrl}
              onChange={(e) => setTestUrl(e.target.value)}
              placeholder="https://example.com/watch/123"
              className="flex-1"
              aria-label="Test URL"
            />
            <button type="button" onClick={() => void runTest()} disabled={testing} className={btnSecondary}>
              {testing ? 'Running…' : 'Run test'}
            </button>
          </div>
          {testResult && (
            <div className="mt-4">
              {testResult.errors.length > 0 && (
                <div className="rounded-lg border border-red-800 bg-red-950/50 p-3 mb-3">
                  <p className="text-sm font-medium text-red-300 mb-1">Errors</p>
                  <ul className="list-disc list-inside text-sm text-red-200">
                    {testResult.errors.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-zinc-400 border-b border-zinc-800">
                    <th className="py-2 pr-3 font-medium">Field</th>
                    <th className="py-2 font-medium">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(testResult.row).map(([k, v]) => (
                    <tr key={k} className="border-b border-zinc-800/60">
                      <td className="py-2 pr-3 font-mono text-zinc-400">{k}</td>
                      <td className="py-2 break-all">{v || <span className="text-zinc-600">—</span>}</td>
                    </tr>
                  ))}
                  {Object.keys(testResult.row).length === 0 && (
                    <tr><td colSpan={2} className="py-2 text-zinc-500">No values extracted.</td></tr>
                  )}
                </tbody>
              </table>
              {testResult.rawHtmlSnippet && (
                <details className="mt-3 text-xs">
                  <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">Raw HTML snippet</summary>
                  <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-zinc-950 border border-zinc-800 p-3 whitespace-pre-wrap break-all text-zinc-300">
                    {testResult.rawHtmlSnippet}
                  </pre>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-3">
        <button type="submit" disabled={submitting} className={btnPrimary}>
          {submitting ? 'Saving…' : submitLabel}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={btnSecondary}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
