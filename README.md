# Visual Web Scraper Dashboard


## Live on GitHub Pages — Browser mode (no backend)

Live: https://seqadakad79-pixel.github.io/visual-web-scraper-dashboard/

On GitHub Pages the dashboard runs in **Browser mode** by default: crawling and
extraction happen in your browser, fetching pages through public CORS proxy
fallbacks (direct → AllOrigins → Jina Reader HTML → CodeTabs → cors.lol →
corsfix → cors.workers.dev → corsproxy.io → cors.eu.org → AllOrigins JSON →
Jina Reader markdown → markdown.new), with
automatic retry + exponential backoff on transient proxy failures
(429/5xx/timeouts) and rejection of proxy responses that belong to a
different site. The HTML proxy that last worked for a host is tried first.
Reader-markdown routes (r.jina.ai / markdown.new) are converted to HTML with
og/meta tags, links and images, so extraction still works when every HTML
proxy is down. Before crawling, the site's public **WordPress REST API** and
**sitemap** are also checked for content URLs, so matched pages are queued
even if listing pages cannot be fetched. No login/paywall bypass.
No server, install, or Backend API base is needed — leave it blank.
**Max extracted pages** counts only matched pages; seed/listing/category
discovery pages use a separate **Discovery budget** (0 = auto) and never
consume the extraction budget. Matched URLs are always crawled first,
then listing/pagination pages, then everything else.
Templates and crawl history are saved in your browser (localStorage).
Limits: public proxies can be slow or temporarily down (use Retry failed),
JS-rendered pages may extract less than Playwright, and URLs pass through
third-party proxies — never scrape private/logged-in pages this way.
For large/production crawls, run the Node backend below and switch
Run mode to Backend with its URL as the API base.

Production-ready visual web scraper: crawl one or many websites, auto-discover
URLs matching `/movie`, `/video`, `/watch` or any custom URL/Regex pattern,
open every matched page and extract structured data — then preview, edit and
export to **CSV, XLSX or JSON**.

**Stack:** React + TypeScript + Tailwind CSS (frontend) · Node.js + Express +
Crawlee + Playwright + Cheerio (backend).

> Only scrape websites you own or have permission to scrape. The crawler
> respects `robots.txt` by default and never bypasses logins, paywalls or
> bot protection.

## Features

- **Crawl** one or multiple seed websites; same-host or cross-host; max
  pages/depth, concurrency, per-page delay (efficient large-site crawling with
  Crawlee request queues + duplicate-URL skipping).
- **URL discovery** by substring or Regex patterns (one per line).
- **Extraction methods** (unlimited editable fields, no code change):
  CSS Selector, XPath, Regex (with capture group), JSON-LD path, Meta Tags,
  Open Graph, HTML Attributes, JavaScript Variables.
- Built-in fields: Title, Video URL, Thumbnail URL, Description, Tags,
  Model Name, Category, Duration, Views, Upload Date — plus unlimited custom
  fields. Multiple values (Tags/Models/Categories/Actors/Images) are
  de-duplicated and combined into one CSV field with your separator.
- Custom Regex example:
  `https:\/\/cdn\d+\.servisehost\.com\/[^"'\s,]+_720p\.mp4`
- **Preview** a single page before crawling; **edit** extracted rows inline.
- **Export** CSV / XLSX / JSON with column choose, rename, reorder and hide.
- **Templates** per website (save/load/delete), **crawl history**,
  live **progress + logs** (SSE), error list and **retry failed pages**.
- Engines: Cheerio (fast, static HTML) or Playwright (JavaScript-rendered).

## Run locally

```bash
npm install
npx playwright install chromium   # only needed for Playwright engine
npm run dev                       # API :8787 + UI :5173
```

Open http://localhost:5173

## Production (single server)

```bash
npm install
npx playwright install --with-deps chromium
npm run build
PORT=8787 npm start              # serves API + built frontend
```

Deploy the backend anywhere Node 20+ runs (VPS, Render, Railway, Fly.io…).
Set `DATA_DIR` to a persistent folder for templates/history if needed.

## GitHub Pages (frontend only)

The static frontend can be hosted on GitHub Pages; crawling still needs the
backend server above. In the dashboard header, set **Backend API base** to
your deployed server URL.

```bash
npm run build:pages   # outputs docs/ for Pages (branch main, folder /docs)
```

## API

| Endpoint | Description |
|---|---|
| `GET /api/health` | Health check |
| `POST /api/preview` | `{url, fields}` → extracted row |
| `POST /api/jobs` | Start crawl job with full config |
| `GET /api/jobs` / `GET /api/jobs/:id` | History / job detail |
| `GET /api/jobs/:id/events` | SSE progress + logs |
| `POST /api/jobs/:id/stop` | Stop a running job |
| `POST /api/jobs/:id/retry` | Retry failed URLs as a new job |
| `GET/POST /api/templates`, `DELETE /api/templates/:id` | Template CRUD |

## Tests

```bash
npm test        # extractor unit tests (all rule types)
npm run build   # typecheck + frontend + backend build
```

Created by Ruhan

## Live PHP backend
`backend-php/scraper-api/index.php` is a fetch-proxy backend (SSRF protection, rate limit 600/hr/IP, CORS). Deploy the `scraper-api` folder to InfinityFree `htdocs/scraper-api/`. Dashboard defaults Backend API base to `https://desi4k.page.gd/scraper-api` (a previously saved old default is migrated automatically; custom values are kept); Auto mode tries it first, Backend mode uses it only. Health: `/scraper-api/index.php?action=health`.

> **InfinityFree browser-check caveat:** InfinityFree may serve its AES
> browser check to cross-origin `fetch()` calls from GitHub Pages, which
> blocks the own-backend route. In **Auto** mode that route simply fails and
> the public proxy fallbacks (AllOrigins, Jina Reader, markdown.new, …) still
> run, so crawling keeps working. **Backend-only** mode has no fallback and
> can fail while the check is active.
