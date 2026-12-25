// Shared types — canonical API contract for the Scraper Dashboard.
// This file is copied verbatim into backend/src/types.ts and frontend/src/types.ts.
// Do not diverge: both packages must use these exact shapes.

export type Engine = 'cheerio' | 'playwright' | 'auto';

export type FieldType =
  | 'css'
  | 'xpath'
  | 'regex'
  | 'jsonld'
  | 'meta'
  | 'og'
  | 'attribute'
  | 'jsvar';

export type FieldTransform =
  | 'trim'
  | 'lowercase'
  | 'uppercase'
  | 'number'
  | 'first'
  | 'last';

export interface FieldDef {
  id: string;
  name: string;
  type: FieldType;
  /** css selector / attribute selector / xpath base selector (type-dependent) */
  selector?: string;
  /** attribute name for 'attribute' type, or attribute to read from a css-selected element */
  attribute?: string;
  /** regex source (without delimiters). Runs against raw HTML, or against a css-selected element's HTML/text when selector is set. */
  regex?: string;
  /** dot-path for jsonld, e.g. "name", "author.name", "thumbnailUrl" */
  jsonPath?: string;
  /** meta name/property for 'meta' type, e.g. "description" or "og:title" */
  metaName?: string;
  /** JS expression for 'jsvar' type, e.g. "window.__DATA__.video.url" */
  jsExpression?: string;
  /** collect all matches instead of the first */
  multiple?: boolean;
  /** separator used to join multiple values into one string field (default " | ") */
  separator?: string;
  transform?: FieldTransform;
  required?: boolean;
  fallbackValue?: string;
}

export interface DedupeConfig {
  skipDuplicateUrls: boolean;
  skipDuplicateValues: boolean;
  /** 'videoUrl' | 'title+url' | field name */
  valueKey: string;
}

export interface CrawlSettings {
  maxPages: number;
  maxDepth: number;
  concurrency: number;
  delayMs: number;
  respectRobots: boolean;
  timeoutMs: number;
  /** when true, run extraction on every visited page, not only include-pattern matches */
  extractFromAllPages?: boolean;
}

export interface JobStats {
  discovered: number;
  visited: number;
  succeeded: number;
  failed: number;
  skippedDuplicates: number;
  extracted: number;
}

export interface JobError {
  url: string;
  message: string;
  at: string;
}

export type JobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface Job {
  id: string;
  name: string;
  status: JobStatus;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Engine;
  settings: CrawlSettings;
  fields: FieldDef[];
  dedupe: DedupeConfig;
  stats: JobStats;
  errors: JobError[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface CreateJobBody {
  name: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Engine;
  maxPages: number;
  maxDepth: number;
  concurrency: number;
  delayMs: number;
  respectRobots: boolean;
  timeoutMs: number;
  extractFromAllPages?: boolean;
  fields: FieldDef[];
  dedupe: DedupeConfig;
}

export interface ResultRow {
  id: string;
  jobId: string;
  url: string;
  fields: Record<string, string>;
  extractedAt: string;
}

export interface Template {
  id: string;
  name: string;
  description: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Engine;
  settings: CrawlSettings;
  fields: FieldDef[];
  dedupe: DedupeConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ExportColumn {
  field: string;
  label: string;
  visible: boolean;
}

export interface LogLine {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface TestExtractionBody {
  url: string;
  fields: FieldDef[];
  engine: Engine;
}

export interface TestExtractionResult {
  row: Record<string, string>;
  rawHtmlSnippet?: string;
  errors: string[];
}

export const DEFAULT_FIELDS: FieldDef[] = [
  { id: 'title', name: 'Title', type: 'css', selector: 'h1', transform: 'trim', required: true },
  { id: 'videoUrl', name: 'Video URL', type: 'regex', regex: 'https?://[^"\'\\s,]+\\.mp4', transform: 'trim' },
  { id: 'thumbnailUrl', name: 'Thumbnail URL', type: 'og', metaName: 'og:image', transform: 'trim' },
  { id: 'description', name: 'Description', type: 'meta', metaName: 'description', transform: 'trim' },
  { id: 'tags', name: 'Tags', type: 'css', selector: '.tag, [rel="tag"]', multiple: true, separator: ' | ', transform: 'trim' },
  { id: 'modelName', name: 'Model Name', type: 'css', selector: '.model, [itemprop="actor"]', transform: 'trim' },
  { id: 'category', name: 'Category', type: 'css', selector: '.category', multiple: true, separator: ' | ', transform: 'trim' },
  { id: 'duration', name: 'Duration', type: 'jsonld', jsonPath: 'duration', transform: 'trim' },
  { id: 'views', name: 'Views', type: 'css', selector: '.views', transform: 'number' },
  { id: 'uploadDate', name: 'Upload Date', type: 'jsonld', jsonPath: 'uploadDate', transform: 'trim' },
];

export const DEFAULT_DEDUPE: DedupeConfig = {
  skipDuplicateUrls: true,
  skipDuplicateValues: true,
  valueKey: 'videoUrl',
};

export const DEFAULT_SETTINGS: CrawlSettings = {
  maxPages: 100,
  maxDepth: 3,
  concurrency: 5,
  delayMs: 0,
  respectRobots: true,
  timeoutMs: 300000,
  extractFromAllPages: false,
};

export const URL_PRESETS = ['/movie', '/video', '/watch'] as const;
