export type ExtractType = 'css' | 'xpath' | 'regex' | 'jsonld' | 'meta' | 'og' | 'attribute' | 'jsvar';

export interface FieldRule {
  id: string;
  name: string;
  type: ExtractType;
  /** CSS selector, XPath, regex, JSON-LD path, meta name, OG property or JS variable path. */
  expression: string;
  /** Attribute to read for css/xpath/attribute rules; empty = text content. */
  attribute?: string;
  multiple?: boolean;
  separator?: string;
  regexGroup?: number;
  regexFlags?: string;
}

export interface CrawlConfig {
  seeds: string[];
  urlPatterns: string[];
  fields: FieldRule[];
  mode: 'cheerio' | 'playwright';
  maxPages: number;
  maxDepth: number;
  concurrency: number;
  delayMs: number;
  sameHostOnly: boolean;
  respectRobots: boolean;
  includeSeeds: boolean;
  userAgent?: string;
}

export type Row = Record<string, string>;

export interface CrawlLog { at: string; level: 'info' | 'warn' | 'error'; message: string; url?: string }

export interface Job {
  id: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  createdAt: string;
  finishedAt?: string;
  config: CrawlConfig;
  visited: number;
  matched: number;
  extracted: number;
  failed: string[];
  rows: Row[];
  logs: CrawlLog[];
  error?: string;
}

export interface Template { id: string; name: string; createdAt: string; config: Omit<CrawlConfig, 'seeds'> & { seeds?: string[] } }
