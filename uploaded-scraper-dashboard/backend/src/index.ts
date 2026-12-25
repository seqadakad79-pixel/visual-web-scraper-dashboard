import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import path from 'node:path';

// Keep Crawlee's on-disk storage inside the backend data dir (or off
// entirely when DATA_DIR is set) and never in the project root. These
// env vars are read when Crawlee constructs its Configuration, which
// happens lazily at crawler construction, so setting them here is in time.
process.env.CRAWLEE_STORAGE_DIR ??= path.join(
  process.env.DATA_DIR || path.join(process.cwd(), 'data'),
  'crawlee-storage',
);
process.env.CRAWLEE_PERSIST_STORAGE ??= 'false';
import { loadAll } from './services/store.js';
import { jobsRouter } from './routes/jobs.js';
import { templatesRouter } from './routes/templates.js';
import { testExtractionRouter } from './routes/testExtraction.js';

const PORT = Number(process.env.PORT || 3001);
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

loadAll();

const app = express();
app.use(cors({ origin: FRONTEND_URL }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api/jobs', jobsRouter);
app.use('/api/templates', templatesRouter);
app.use('/api/test-extraction', testExtractionRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`Scraper Dashboard backend listening on port ${PORT}`);
});
