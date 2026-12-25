/** Field extraction engine — works against a Cheerio-loaded page and,
 *  for Playwright, a live Page object (jsvar only; everything else is
 *  computed from the same raw HTML / Cheerio tree).
 *
 *  XPath support: full XPath evaluation via the `xpath` package over an
 *  xmldom parse of the page serialised as XML by Cheerio ($.xml()).
 *  Supported subset is whatever the `xpath` package implements (XPath 1.0),
 *  which covers the common forms:
 *    //div[@class="x"]  //a[@href]  //*[contains(text(),"y")]
 *    //tag/text()  //tag/@attr  //tag[contains(@class,"x")]
 *  Results are normalised to strings (attribute value, text-node value,
 *  or element textContent).
 */

import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { DOMParser } from '@xmldom/xmldom';
import * as xpath from 'xpath';
import type { FieldDef, FieldTransform } from '../types.js';

export interface ExtractOutcome {
  fields: Record<string, string>;
  errors: string[];
}

const SEP_DEFAULT = ' | ';

function applyTransformToList(values: string[], transform?: FieldTransform): string[] {
  let list = values.map((v) => (v ?? '').toString());
  if (!transform) return list;
  switch (transform) {
    case 'trim':
      return list.map((v) => v.trim());
    case 'lowercase':
      return list.map((v) => v.toLowerCase());
    case 'uppercase':
      return list.map((v) => v.toUpperCase());
    case 'number':
      return list.map((v) => {
        const m = v.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
        return m ? m[0] : '';
      });
    case 'first':
      return list.length ? [list[0]] : [];
    case 'last':
      return list.length ? [list[list.length - 1]] : [];
    default:
      return list;
  }
}

function finishField(field: FieldDef, values: string[], errors: string[]): string {
  let list = applyTransformToList(values, field.transform);
  // 'first'/'last' transforms already reduce the list; for other
  // transforms, `multiple: false` means keep only the first value.
  if (!field.multiple && field.transform !== 'first' && field.transform !== 'last') {
    list = list.filter((v) => v !== '');
    list = list.length ? [list[0]] : [];
  }
  list = list.filter((v) => v !== '');
  let out = list.join(field.separator ?? SEP_DEFAULT);
  if (!out && field.fallbackValue !== undefined && field.fallbackValue !== '') {
    out = field.fallbackValue;
  }
  if (!out && field.required) {
    errors.push(`Required field "${field.name}" (${field.id}) was empty`);
  }
  return out;
}

/** Collect values from a Cheerio selection: text, or a named attribute. */
function valuesFromSelection(
  $: CheerioAPI,
  sel: ReturnType<CheerioAPI>,
  attribute?: string,
): string[] {
  const out: string[] = [];
  sel.each((_i, el) => {
    if (attribute) {
      const v = $(el).attr(attribute);
      if (v !== undefined && v !== null) out.push(String(v));
    } else {
      out.push($(el).text());
    }
  });
  return out;
}

/** Evaluate an XPath expression against the page.
 *  The page is serialised through Cheerio's XML serialiser ($.xml()),
 *  which self-closes void elements, so the result is well-formed XML
 *  that xmldom can parse (raw HTML is not valid XML and xmldom's
 *  HTML parser puts elements in the XHTML namespace, which plain
 *  XPath expressions cannot match). */
function evaluateXPath($: CheerioAPI, expression: string): string[] {
  const xml = $.xml();
  const doc = new DOMParser({
    onError: () => {
      /* ignore malformed-HTML parse warnings */
    },
  }).parseFromString(xml, 'text/xml');
  let nodes: unknown;
  try {
    nodes = xpath.select(expression, doc as unknown as Document);
  } catch (err) {
    throw new Error(`Invalid XPath "${expression}": ${(err as Error).message}`);
  }
  const out: string[] = [];
  if (typeof nodes === 'string' || typeof nodes === 'number' || typeof nodes === 'boolean') {
    out.push(String(nodes));
    return out;
  }
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      const n = node as {
        nodeType?: number;
        nodeValue?: string | null;
        value?: string;
        textContent?: string | null;
      };
      if (n.nodeType === 2 || n.nodeType === 3) {
        if (n.nodeValue !== undefined && n.nodeValue !== null) out.push(n.nodeValue);
        else if (n.value !== undefined) out.push(n.value);
      } else if (n.textContent !== undefined && n.textContent !== null) {
        out.push(n.textContent);
      } else if (typeof node === 'string') {
        out.push(node);
      }
    }
  }
  return out;
}

function collectJsonLdObjects($: CheerioAPI): unknown[] {
  const objects: unknown[] = [];
  $('script[type="application/ld+json"]').each((_i, el) => {
    const text = $(el).text().trim();
    if (!text) return;
    try {
      const parsed: unknown = JSON.parse(text);
      flattenJsonLd(parsed, objects);
    } catch {
      // Skip unparseable JSON-LD blocks.
    }
  });
  return objects;
}

function flattenJsonLd(value: unknown, out: unknown[]): void {
  if (Array.isArray(value)) {
    for (const item of value) flattenJsonLd(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      for (const item of obj['@graph'] as unknown[]) flattenJsonLd(item, out);
    }
    out.push(value);
  }
}

function resolveDotPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      cur = Number.isInteger(idx) ? cur[idx] : cur.map((it) => resolveDotPath(it, part));
      continue;
    }
    if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function stringifyValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function valuesFromJsonLd(objects: unknown[], jsonPath: string): string[] {
  const out: string[] = [];
  for (const obj of objects) {
    const v = resolveDotPath(obj, jsonPath);
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        const s = stringifyValue(item);
        if (s) out.push(s);
      }
    } else {
      const s = stringifyValue(v);
      if (s) out.push(s);
    }
  }
  return out;
}

function runRegex(source: string, pattern: string, multiple: boolean): string[] {
  let re: RegExp;
  try {
    re = new RegExp(pattern, 'g');
  } catch (err) {
    throw new Error(`Invalid regex "${pattern}": ${(err as Error).message}`);
  }
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    out.push(m[1] !== undefined ? m[1] : m[0]);
    if (!multiple) break;
    if (m[0] === '') re.lastIndex++;
  }
  return out;
}

/** Extract the value of a JS variable expression from inline <script> text.
 *  Best effort for Cheerio mode (no JS engine): find the object literal
 *  assigned to the root variable, evaluate just that literal, and resolve
 *  the remaining path; fall back to a regex search for the leaf key. */
export function extractJsVarFromScripts(scriptTexts: string[], expression: string): string {
  const expr = expression.trim();
  const parts = expr.split('.').filter(Boolean);
  // Strip a leading "window" segment.
  const pathParts = parts[0] === 'window' ? parts.slice(1) : parts;
  if (pathParts.length === 0) return '';
  const root = pathParts[0];
  const rest = pathParts.slice(1);

  for (const text of scriptTexts) {
    // 1) Object-literal assignment: `root = {...}` / `var root = {...}` /
    //    `window.root = {...}` — balanced-brace scan, then evaluate the
    //    literal only (no other page code runs).
    const assignRe = new RegExp(`(?:var|let|const)?\\s*(?:window\\.)?${escapeRegExp(root)}\\s*=\\s*\\{`, 'g');
    let am: RegExpExecArray | null;
    while ((am = assignRe.exec(text)) !== null) {
      const braceStart = text.indexOf('{', am.index);
      if (braceStart === -1) continue;
      const literal = extractBalanced(text, braceStart);
      if (!literal) continue;
      try {
        // eslint-disable-next-line @typescript-eslint/no-implied-eval
        const obj = new Function(`return (${literal});`)() as unknown;
        const v = rest.length ? resolveDotPath(obj, rest.join('.')) : obj;
        const s = stringifyValue(v);
        if (s) return s;
      } catch {
        // Fall through to the regex search.
      }
    }
    // 2) Regex fallback: look for the leaf key as "key": "value" / key: 'value'.
    const leaf = pathParts[pathParts.length - 1];
    const leafRe = new RegExp(
      `["']?${escapeRegExp(leaf)}["']?\\s*:\\s*["']([^"']+)["']`,
    );
    const lm = leafRe.exec(text);
    if (lm) return lm[1];
    // 3) Direct string assignment containing the full dotted path.
    const directRe = new RegExp(`${escapeRegExp(expr)}\\s*=\\s*["']([^"']+)["']`);
    const dm = directRe.exec(text);
    if (dm) return dm[1];
  }
  return '';
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractBalanced(text: string, start: number): string | null {
  let depth = 0;
  let inStr: string | null = null;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export interface PageLike {
  /** Playwright Page.evaluate — only present in Playwright mode. */
  evaluate?: (expression: string) => Promise<unknown>;
}

/** Run one field set against a Cheerio page. `page` is optional and only
 *  used for jsvar fields in Playwright mode. */
export async function extractFields(
  $: CheerioAPI,
  rawHtml: string,
  fields: FieldDef[],
  page?: PageLike,
): Promise<ExtractOutcome> {
  const out: Record<string, string> = {};
  const errors: string[] = [];
  let jsonLdCache: unknown[] | null = null;
  const getJsonLd = (): unknown[] => {
    if (jsonLdCache === null) jsonLdCache = collectJsonLdObjects($);
    return jsonLdCache;
  };

  for (const field of fields) {
    try {
      const values = await extractFieldValues($, rawHtml, field, page, getJsonLd);
      out[field.id] = finishField(field, values, errors);
    } catch (err) {
      const msg = `Field "${field.name}" (${field.id}): ${(err as Error).message}`;
      errors.push(msg);
      out[field.id] = field.fallbackValue ?? '';
    }
  }
  return { fields: out, errors };
}

async function extractFieldValues(
  $: CheerioAPI,
  rawHtml: string,
  field: FieldDef,
  page: PageLike | undefined,
  getJsonLd: () => unknown[],
): Promise<string[]> {
  switch (field.type) {
    case 'css': {
      if (!field.selector) return [];
      const sel = $(field.selector);
      if (!sel.length) return [];
      const list = field.multiple ? valuesFromSelection($, sel, field.attribute) : valuesFromSelection($, sel.first(), field.attribute);
      return list;
    }
    case 'attribute': {
      if (!field.selector || !field.attribute) return [];
      const sel = $(field.selector);
      if (!sel.length) return [];
      const list = field.multiple
        ? valuesFromSelection($, sel, field.attribute)
        : valuesFromSelection($, sel.first(), field.attribute);
      return list;
    }
    case 'xpath': {
      if (!field.selector) return [];
      let values = evaluateXPath($, field.selector);
      // XPath attribute steps (//tag/@attr) are handled by xpath itself;
      // if the expression targets an attribute via field.attribute, also
      // support it explicitly.
      if (field.attribute) {
        values = evaluateXPath($, `${field.selector}/@${field.attribute}`);
      }
      return field.multiple ? values : values.slice(0, 1);
    }
    case 'regex': {
      if (!field.regex) return [];
      let source = rawHtml;
      if (field.selector) {
        const sel = $(field.selector);
        if (sel.length) {
          source = $.html(sel.first()) || sel.first().text() || rawHtml;
        }
      }
      return runRegex(source, field.regex, !!field.multiple);
    }
    case 'jsonld': {
      if (!field.jsonPath) return [];
      const values = valuesFromJsonLd(getJsonLd(), field.jsonPath);
      return field.multiple ? values : values.slice(0, 1);
    }
    case 'meta': {
      if (!field.metaName) return [];
      const name = field.metaName;
      const byName = $(`meta[name="${name}"]`).attr('content');
      if (byName !== undefined) return [byName];
      const byProp = $(`meta[property="${name}"]`).attr('content');
      if (byProp !== undefined) return [byProp];
      return [];
    }
    case 'og': {
      if (!field.metaName) return [];
      const prop = $(`meta[property="${field.metaName}"]`).attr('content');
      if (prop !== undefined) return [prop];
      const byName = $(`meta[name="${field.metaName}"]`).attr('content');
      if (byName !== undefined) return [byName];
      return [];
    }
    case 'jsvar': {
      if (!field.jsExpression) return [];
      if (page?.evaluate) {
        try {
          const v = await page.evaluate(field.jsExpression);
          const s = stringifyValue(v);
          return s ? [s] : [];
        } catch {
          return [];
        }
      }
      const scripts: string[] = [];
      $('script:not([src])').each((_i, el) => {
        const t = $(el).text();
        if (t) scripts.push(t);
      });
      const v = extractJsVarFromScripts(scripts, field.jsExpression);
      return v ? [v] : [];
    }
    default:
      return [];
  }
}

/** Convenience wrapper: load raw HTML with Cheerio and extract. */
export async function extractFromHtml(
  rawHtml: string,
  fields: FieldDef[],
  page?: PageLike,
): Promise<ExtractOutcome> {
  const $ = cheerio.load(rawHtml);
  return extractFields($, rawHtml, fields, page);
}
