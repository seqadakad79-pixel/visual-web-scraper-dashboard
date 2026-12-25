import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import * as cheerio from 'cheerio';
import { chromium } from 'playwright';
import { extractFields } from '../services/extractor.js';

export const testExtractionRouter = Router();

const bodySchema = z.object({
  url: z.string().url(),
  fields: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      type: z.enum(['css', 'xpath', 'regex', 'jsonld', 'meta', 'og', 'attribute', 'jsvar']),
      selector: z.string().optional(),
      attribute: z.string().optional(),
      regex: z.string().optional(),
      jsonPath: z.string().optional(),
      metaName: z.string().optional(),
      jsExpression: z.string().optional(),
      multiple: z.boolean().optional(),
      separator: z.string().optional(),
      transform: z.enum(['trim', 'lowercase', 'uppercase', 'number', 'first', 'last']).optional(),
      required: z.boolean().optional(),
      fallbackValue: z.string().optional(),
    }),
  ),
  engine: z.enum(['cheerio', 'playwright', 'auto']),
});

testExtractionRouter.post('/', async (req: Request, res: Response) => {
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
    return;
  }
  const { url, fields, engine } = parsed.data;
  const errors: string[] = [];
  let rawHtml = '';

  try {
    if (engine === 'playwright') {
      let browser;
      try {
        browser = await chromium.launch({ headless: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const friendly =
          /Executable doesn't exist|browser has not been downloaded|playwright install/i.test(msg)
            ? 'Playwright browser binary is missing on this server. Run `npx playwright install chromium` on the host, then retry.'
            : msg;
        res.json({ row: {}, errors: [friendly] });
        return;
      }
      try {
        const page = await browser.newPage();
        await page.goto(url, { timeout: 30000, waitUntil: 'domcontentloaded' });
        rawHtml = await page.content();
        const $ = cheerio.load(rawHtml);
        const outcome = await extractFields($, rawHtml, fields, {
          evaluate: (expr: string) => page.evaluate(expr) as Promise<unknown>,
        });
        res.json({
          row: outcome.fields,
          rawHtmlSnippet: rawHtml.slice(0, 2000),
          errors: outcome.errors,
        });
        return;
      } finally {
        await browser.close();
      }
    }

    // cheerio / auto: plain fetch (undici).
    const response = await fetch(url, {
      signal: AbortSignal.timeout(30000),
      headers: { 'User-Agent': 'ScraperDashboard/1.0 (+test-extraction)' },
    });
    if (!response.ok) {
      res.json({ row: {}, errors: [`Fetch failed: HTTP ${response.status} ${response.statusText}`] });
      return;
    }
    rawHtml = await response.text();
    const $ = cheerio.load(rawHtml);
    const outcome = await extractFields($, rawHtml, fields);
    // 'auto': if Cheerio found nothing and a jsvar field exists, the crawl
    // path would retry with Playwright; surface that note here too.
    const hasJsVar = fields.some((f) => f.type === 'jsvar');
    if (engine === 'auto' && hasJsVar && !outcome.fields.title && !outcome.fields.videoUrl) {
      errors.push(
        'Cheerio found no title/videoUrl; a real crawl would retry this URL with Playwright (jsvar field present).',
      );
    }
    res.json({
      row: outcome.fields,
      rawHtmlSnippet: rawHtml.slice(0, 2000),
      errors: [...outcome.errors, ...errors],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.json({ row: {}, rawHtmlSnippet: rawHtml ? rawHtml.slice(0, 2000) : undefined, errors: [msg] });
  }
});
