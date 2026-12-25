import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Template } from '../types.js';
import { newId, persistTemplates, templates } from '../services/store.js';

export const templatesRouter = Router();

const templateSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  seedUrls: z.array(z.string().url()),
  includePatterns: z.array(z.string()),
  excludePatterns: z.array(z.string()),
  engine: z.enum(['cheerio', 'playwright', 'auto']),
  settings: z.object({
    maxPages: z.number().int().min(1),
    maxDepth: z.number().int().min(0),
    concurrency: z.number().int().min(1),
    delayMs: z.number().int().min(0),
    respectRobots: z.boolean(),
    timeoutMs: z.number().int().min(1000),
    extractFromAllPages: z.boolean().optional(),
  }),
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
  dedupe: z.object({
    skipDuplicateUrls: z.boolean(),
    skipDuplicateValues: z.boolean(),
    valueKey: z.string().min(1),
  }),
});

function getTemplate(req: Request, res: Response): Template | null {
  const t = templates.get(req.params.id);
  if (!t) {
    res.status(404).json({ error: 'Template not found' });
    return null;
  }
  return t;
}

templatesRouter.get('/', (_req, res) => {
  const list = [...templates.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ templates: list });
});

templatesRouter.post('/', (req, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
    return;
  }
  const now = new Date().toISOString();
  const template: Template = {
    id: newId(),
    ...parsed.data,
    description: parsed.data.description ?? '',
    createdAt: now,
    updatedAt: now,
  };
  templates.set(template.id, template);
  persistTemplates();
  res.status(201).json({ template });
});

templatesRouter.get('/:id/apply', (req, res) => {
  const t = getTemplate(req, res);
  if (!t) return;
  res.json({
    draft: {
      name: `${t.name} (copy)`,
      description: t.description,
      seedUrls: t.seedUrls,
      includePatterns: t.includePatterns,
      excludePatterns: t.excludePatterns,
      engine: t.engine,
      settings: t.settings,
      fields: t.fields,
      dedupe: t.dedupe,
    },
  });
});

templatesRouter.get('/:id', (req, res) => {
  const t = getTemplate(req, res);
  if (!t) return;
  res.json({ template: t });
});

templatesRouter.put('/:id', (req, res) => {
  const t = getTemplate(req, res);
  if (!t) return;
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join('; ') });
    return;
  }
  const updated: Template = {
    ...t,
    ...parsed.data,
    description: parsed.data.description ?? '',
    updatedAt: new Date().toISOString(),
  };
  templates.set(updated.id, updated);
  persistTemplates();
  res.json({ template: updated });
});

templatesRouter.delete('/:id', (req, res) => {
  const t = getTemplate(req, res);
  if (!t) return;
  templates.delete(t.id);
  persistTemplates();
  res.json({ ok: true });
});
