import * as cheerio from 'cheerio';
import { DOMParser } from '@xmldom/xmldom';
import xpath from 'xpath';
import type { FieldRule, Row } from './types.js';

const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();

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

/** Match a URL against user patterns: regex if valid, else substring. Empty list = match all. */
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
    // drop common tracking params for dedupe stability
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.href;
  } catch { return null; }
}

function jsonLdValues($: cheerio.CheerioAPI, path: string): string[] {
  const docs: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try { docs.push(JSON.parse($(el).text())); } catch { /* ignore malformed JSON-LD */ }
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
      // also search nested objects/@graph for the remaining path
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
      // balanced-brace scan respecting strings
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

function xpathValues(html: string, expr: string, attribute?: string): string[] {
  try {
    const xml = cheerio.load(html).xml().replace(/<!DOCTYPE[^>]*>/i, '');
    const doc = new DOMParser({ onError: () => {} } as never).parseFromString(xml, 'text/xml');
    const result = xpath.select(expr, doc as never);
    const nodes = Array.isArray(result) ? result : [result];
    return nodes.map((n: unknown) => {
      if (typeof n === 'string' || typeof n === 'number' || typeof n === 'boolean') return clean(n);
      const node = n as { nodeType?: number; value?: string; textContent?: string; getAttribute?: (a: string) => string | null };
      if (node.nodeType === 2) return clean(node.value); // attribute node
      if (attribute && node.getAttribute) return clean(node.getAttribute(attribute));
      return clean(node.textContent);
    });
  } catch { return []; }
}

export function extractField(html: string, pageUrl: string, rule: FieldRule): string[] {
  const $ = cheerio.load(html);
  let values: string[] = [];
  const expr = (rule.expression || '').trim();
  try {
    switch (rule.type) {
      case 'css':
      case 'attribute': {
        $(expr).each((_, el) => {
          const v = rule.attribute
            ? (rule.attribute === 'html' ? $(el).html() ?? '' : $(el).attr(rule.attribute) ?? '')
            : $(el).text();
          values.push(v);
        });
        break;
      }
      case 'xpath': values = xpathValues(html, expr, rule.attribute); break;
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
      case 'jsonld': values = jsonLdValues($, expr); break;
      case 'meta': {
        $(`meta[name="${expr}"], meta[property="${expr}"], meta[itemprop="${expr}"]`).each((_, el) => { values.push($(el).attr('content') ?? ''); });
        if (!values.length && expr.toLowerCase() === 'title') values.push($('title').first().text());
        break;
      }
      case 'og': {
        const prop = expr.startsWith('og:') || expr.startsWith('twitter:') ? expr : `og:${expr}`;
        $(`meta[property="${prop}"], meta[name="${prop}"]`).each((_, el) => { values.push($(el).attr('content') ?? ''); });
        break;
      }
      case 'jsvar': values = jsVarValues(html, expr); break;
    }
  } catch { values = []; }
  values = dedupe(values.map((v) => resolveUrl(clean(v), pageUrl)));
  return rule.multiple ? values : values.slice(0, 1);
}

export function extractRow(html: string, pageUrl: string, fields: FieldRule[]): Row {
  const row: Row = { 'Source URL': pageUrl };
  for (const f of fields) {
    if (!f.name.trim()) continue;
    const vals = extractField(html, pageUrl, f);
    row[f.name] = vals.join(f.separator ?? ', ');
  }
  return row;
}

export function discoverLinks(html: string, pageUrl: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $('a[href]').each((_, el) => {
    const n = normalizeUrl($(el).attr('href') ?? '', pageUrl);
    if (n) out.add(n);
  });
  return [...out];
}
