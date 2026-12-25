=== DesiPornVideo Scraper API ===
Contributors: ruhan
Tags: rest api, scraper, fetch proxy, cors
Requires at least: 6.0
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Fetch-proxy REST API backend for the Visual Web Scraper Dashboard.

== Description ==

Provides two REST endpoints used by the Visual Web Scraper Dashboard
(https://seqadakad79-pixel.github.io/visual-web-scraper-dashboard/):

* `GET /wp-json/scraper/v1/health` — health check.
* `GET /wp-json/scraper/v1/fetch?url=<url>` — fetches a public page
  server-side and returns its HTML/text body, so the dashboard can crawl
  without public CORS proxies.

Protection built in:

* Origin-restricted CORS (default: the GitHub Pages dashboard origin).
* SSRF validation on the URL and every redirect hop: http/https only,
  ports 80/443 only, no credentials in URL, private/reserved/loopback/
  link-local/CGNAT addresses rejected, plus WordPress core
  `reject_unsafe_urls` as a second layer.
* Per-IP rate limit (default 600/hour) and global rate limit
  (default 6000/hour), 4 MB response cap, text content types only.
* No cookies or credentials are ever sent upstream — public pages only,
  no login or paywall bypass. Login/admin paths are blocked.
* Optional token (Settings > Scraper API): if set, `/fetch` requires an
  `X-Scraper-Token` header. Leave it empty for the public dashboard.

== Installation ==

1. Upload the plugin zip in wp-admin > Plugins > Add New > Upload Plugin.
2. Activate it.
3. Check `https://desipornvideo.com/wp-json/scraper/v1/health`.
4. In the dashboard, Backend API base defaults to
   `https://desipornvideo.com/wp-json/scraper/v1` (Auto mode tries it
   first, then public proxy fallbacks).

== Changelog ==

= 1.0.0 =
* Initial release.
