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
Auto mode first tries the own WordPress backend on desipornvideo.com
(Scraper API plugin, see below), then these public fallbacks — no server
install is needed for Browser mode.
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

## Live backend — WordPress Scraper API plugin (desipornvideo.com)

`wordpress-plugin/desipornvideo-scraper-api/` is a standalone WordPress
plugin that turns desipornvideo.com into the dashboard's fetch-proxy
backend — no InfinityFree browser check in the way. Install the zip
(`desipornvideo-scraper-api-v1.0.0.zip`) via wp-admin > Plugins > Add New >
Upload Plugin, then activate. Endpoints:

- `GET https://desipornvideo.com/wp-json/scraper/v1/health`
- `GET https://desipornvideo.com/wp-json/scraper/v1/fetch?url=<url>`

Dashboard defaults Backend API base to
`https://desipornvideo.com/wp-json/scraper/v1` (previously saved InfinityFree
defaults are migrated automatically; custom values are kept). **Auto** mode
tries it first, then public proxy fallbacks — so crawling keeps working even
before the plugin is installed. **Backend** mode uses it only. **Browser**
mode skips it entirely.

Protection: origin-restricted CORS (default
`https://seqadakad79-pixel.github.io`, editable under wp-admin > Settings >
Scraper API), SSRF validation on the URL and every redirect hop
(http/https, ports 80/443, no credentials, private/reserved/loopback/
link-local addresses rejected, WordPress `reject_unsafe_urls` as a second
layer), per-IP rate limit 600/hr + global 6000/hr, 4 MB response cap, text
content types only. No cookies/credentials are sent upstream — public
pages only, no login/paywall bypass. An optional token can be set in the
plugin settings for private clients; leave it empty for the public
dashboard (a token in public JS would protect nothing — origin + rate
limits are the controls).

The older standalone PHP backend (`backend-php/scraper-api/index.php`,
InfinityFree) is kept for reference; its `/index.php?action=fetch` contract
is still supported if set as a custom Backend API base.
