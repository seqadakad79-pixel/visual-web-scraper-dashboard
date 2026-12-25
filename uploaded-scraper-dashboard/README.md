# Visual Web Scraper Dashboard

A complete, production-ready dashboard for crawling websites and extracting
structured data — with a visual, no-code extraction-pattern editor.

- **Crawl** one or multiple seed websites, discover URLs matching `/movie`,
  `/video`, `/watch` (or any custom glob / regex pattern), and extract data
  from every matched page.
- **Extract** with CSS selectors, XPath, Regex, JSON-LD, Meta Tags,
  Open Graph, HTML attributes, and JavaScript variables — all configurable
  per field, without changing code.
- **Preview** extracted data before exporting, **edit** rows inline, and
  **export** to CSV, XLSX, and JSON with choosable, renamable, reorderable,
  hideable columns.
- **Save and load** extraction templates per website; **skip duplicates**
  (URLs and values); watch **live progress, logs, errors**, retry failed
  pages, and keep **crawl history**.

## Stack

| Part     | Technology |
|----------|------------|
| Backend  | Node.js 20+ · Express · TypeScript (strict) · Crawlee (CheerioCrawler + PlaywrightCrawler) · Playwright · Cheerio · xlsx (SheetJS) · csv-stringify · zod |
| Frontend | React 18 · Vite 5 · TypeScript · Tailwind CSS v3 · lucide-react |
| Storage  | JSON files under `backend/data/` (no database) |

## Prerequisites

- Node.js 20+ and npm.
- For **Playwright mode** (JS-rendered pages and `jsvar` extraction), install
  a browser once on the host:

  ```bash
  npx playwright install chromium
  ```

  Cheerio mode works without any browser. If the browser binary is missing,
  Playwright jobs fail gracefully with a clear error message instead of
  crashing the server.

## Quick start

```bash
# 1. Backend
cd backend
npm install
npm run build
npm start          # listens on http://localhost:3001

# 2. Frontend (new terminal)
cd frontend
npm install
npm run dev        # http://localhost:5173 (proxies /api to the backend)
```

For production, build the frontend (`npm run build` in `frontend/`) and serve
`frontend/dist/` from any static host, pointing `VITE_API_URL` at the backend
(or serve both from the same origin and leave it unset).

## Environment variables

| Variable      | Default                         | Description |
|---------------|---------------------------------|-------------|
| `PORT`        | `3001`                          | Backend listen port |
| `FRONTEND_URL`| `http://localhost:5173`         | Allowed CORS origin for the backend |
| `DATA_DIR`    | `<backend>/data`                | Where jobs, templates, results and the seen-URL store live |
| `VITE_API_URL`| `''` (same origin, via Vite proxy in dev) | Base URL the frontend uses for API calls |

## How it works

### Crawling

- Each job takes multiple seed URLs, include/exclude patterns, an engine
  (`cheerio` | `playwright` | `auto`), and limits (max pages, max depth,
  concurrency, request delay, per-job timeout, robots.txt).
- Every visited page is scanned for links; links are resolved, normalized
  (fragment stripped, host lowercased, query params sorted) and tested
  against the patterns. A pattern wrapped in `/.../` is a full regex,
  anything else is a glob (`*` → one path segment, `**` → anything).
- Pages matching an include pattern are **detail pages** and get extracted;
  other pages are used for discovery only (unless "extract from all pages"
  is enabled).
- `auto` engine: Cheerio first; if a page yields no title/video URL and the
  job has a `jsvar` field, that page is retried with Playwright (logged).
- Duplicates: a global seen-URL store (`backend/data/seen-urls.json`,
  last 50,000 URLs) skips URLs across jobs; value dedupe skips rows whose
  dedupe key (video URL, title+URL, or any field) was already extracted.

### Extraction fields

Each field is `{ id, name, type, selector?, attribute?, regex?, jsonPath?,
metaName?, jsExpression?, multiple?, separator?, transform?, required?,
fallbackValue? }`:

| Type        | How it extracts |
|-------------|-----------------|
| `css`       | CSS selector → text (or `attribute` from the element) |
| `xpath`     | XPath 1.0 expression against the page DOM |
| `regex`     | Regex against raw HTML, or against a CSS-selected element's HTML/text; capture group 1 wins when present |
| `jsonld`    | `script[type="application/ld+json"]` (arrays + `@graph`), dot-path like `author.name` |
| `meta`      | `meta[name="…"]` or `meta[property="…"]` content |
| `og`        | Open Graph `meta[property="og:…"]` content |
| `attribute` | Any HTML attribute from a CSS-selected element |
| `jsvar`     | Playwright: `page.evaluate(expression)`; Cheerio: the variable resolved from inline `<script>` text |

`multiple` collects all matches and joins them into **one** string field
with the field's separator (default ` | `) — that's how Tags, Models,
Categories, Actors and Images become a single CSV column. `transform`
supports `trim | lowercase | uppercase | number | first | last`.

Built-in standard fields: Title, Video URL, Thumbnail URL, Description,
Tags, Model Name, Category, Duration, Views, Upload Date — all editable,
plus unlimited custom fields.

### API summary (base `/api`)

| Route | Purpose |
|-------|---------|
| `GET /api/health` | Health check |
| `POST /api/jobs` · `GET /api/jobs` · `GET /api/jobs/:id` · `DELETE /api/jobs/:id` | Create / list / get / delete jobs |
| `POST /api/jobs/:id/cancel` · `POST /api/jobs/:id/retry` | Cancel a run; re-queue failed URLs |
| `GET /api/jobs/:id/stream` | SSE: `progress` / `log` / `done` / `error` events |
| `GET /api/jobs/:id/results?limit&offset&search` | Paginated, searchable results |
| `PATCH /api/jobs/:id/results/:rowId` · `DELETE …/results/:rowId` | Edit / delete a row |
| `POST /api/jobs/:id/dedupe` | Remove duplicate rows per the job's dedupe key |
| `POST /api/jobs/:id/export` | Download CSV / XLSX / JSON (streamed, visible columns only) |
| `POST /api/test-extraction` | Extract one URL with a field set — no saving |
| `GET/POST/GET/PUT/DELETE /api/templates` · `GET /api/templates/:id/apply` | Template CRUD; `apply` returns a job draft |

## Project layout

```
scraper-dashboard/
├── README.md
├── shared-types.ts            # canonical contract (copied into both packages)
├── backend/
│   ├── src/
│   │   ├── index.ts           # Express app
│   │   ├── types.ts           # shared contract
│   │   ├── routes/            # jobs.ts, templates.ts, testExtraction.ts
│   │   ├── services/          # crawler.ts, extractor.ts, store.ts
│   │   └── utils/             # urls.ts (normalize/glob/regex), robots.ts
│   ├── data/                  # jobs.json, templates.json, results/, seen-urls.json
│   └── test-fixture/          # tiny static site for the smoke test
└── frontend/
    ├── src/
    │   ├── App.tsx            # sidebar + state-based views
    │   ├── lib/               # api.ts (typed client), toast.tsx, utils.ts
    │   ├── components/        # StatusBadge, FieldEditor, CrawlForm, PatternChips,
    │   │                      # LogViewer, ResultsTable, ColumnManager, StatCard
    │   └── views/             # Dashboard, NewCrawl, Jobs, JobDetail, Templates
    └── vite.config.ts         # /api proxy → http://localhost:3001
```

## Smoke test

`backend/test-fixture/` is a tiny static site (index + 3 video pages with
OG tags, JSON-LD VideoObject, tags, and a JS variable holding an mp4 URL).
To reproduce the verification:

```bash
cd backend/test-fixture && python3 -m http.server 8901 &
cd backend && PORT=3001 DATA_DIR=/tmp/smoke-data node dist/index.js &
# POST a job against http://localhost:8901/ with engine "cheerio",
# include ["/watch/**"], then poll GET /api/jobs/:id until completed
# and GET /api/jobs/:id/results — expect 3 rows, then export CSV/XLSX/JSON.
```

## Responsible use

Only scrape websites you have the right to scrape. Respect `robots.txt`
(the crawler does so when the job enables it) and each site's terms of
service. Do not use this tool to republish other sites' content, personal
data, or copyrighted material without permission.
