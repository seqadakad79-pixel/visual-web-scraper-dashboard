import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error jsdom ships transitively via crawlee; used only to provide DOMParser in Node tests
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com/' });
(globalThis as Record<string, unknown>).DOMParser = dom.window.DOMParser;

const { extractRowClient, crawlClient, fetchHtml, matchesUrl } = await import('../src/clientEngine.ts');

const PAGE = `<!doctype html><html><head>
<title>Fallback Title</title>
<meta property="og:title" content="Movie One">
<meta property="og:image" content="/thumb1.jpg">
<meta name="description" content="A description">
<script type="application/ld+json">{"@type":"VideoObject","name":"Movie One","duration":"PT10M","uploadDate":"2026-12-01","contentUrl":"https://cdn2.servisehost.com/v_720p.mp4"}</script>
<script>var playerConfig = {"sources":[{"file":"https://cdn2.servisehost.com/v_720p.mp4"}],"views":1234};</script>
</head><body>
<h1 class="title">Movie One</h1>
<div class="tags"><a>Action</a><a>Drama</a><a>Action</a></div>
<div class="model"><a>Model A</a><a>Model B</a></div>
<video><source src="/v.mp4"></video>
</body></html>`;

test('client extraction: all methods', () => {
  const row = extractRowClient(PAGE, 'https://example.com/movie/one', [
    { id: '1', name: 'Title', type: 'og', expression: 'title' },
    { id: '2', name: 'CSS Title', type: 'css', expression: 'h1.title' },
    { id: '3', name: 'XPath Title', type: 'xpath', expression: "//h1[@class='title']" },
    { id: '4', name: 'Video URL', type: 'regex', expression: 'https:\\/\\/cdn\\d+\\.servisehost\\.com\\/[^"\'\\s,]+_720p\\.mp4' },
    { id: '5', name: 'Thumbnail URL', type: 'og', expression: 'image' },
    { id: '6', name: 'Description', type: 'meta', expression: 'description' },
    { id: '7', name: 'Tags', type: 'css', expression: '.tags a', multiple: true, separator: ', ' },
    { id: '8', name: 'Model Name', type: 'css', expression: '.model a', multiple: true, separator: ', ' },
    { id: '9', name: 'Duration', type: 'jsonld', expression: 'duration' },
    { id: '10', name: 'Src', type: 'attribute', expression: 'video source', attribute: 'src' },
    { id: '11', name: 'Views', type: 'jsvar', expression: 'playerConfig.views' },
  ]);
  assert.equal(row.Title, 'Movie One');
  assert.equal(row['CSS Title'], 'Movie One');
  assert.equal(row['XPath Title'], 'Movie One');
  assert.equal(row['Video URL'], 'https://cdn2.servisehost.com/v_720p.mp4');
  assert.equal(row['Thumbnail URL'], 'https://example.com/thumb1.jpg');
  assert.equal(row.Description, 'A description');
  assert.equal(row.Tags, 'Action, Drama');
  assert.equal(row['Model Name'], 'Model A, Model B');
  assert.equal(row.Duration, 'PT10M');
  assert.equal(row.Src, 'https://example.com/v.mp4');
  assert.equal(row.Views, '1234');
});

test('fetchHtml falls back through proxies', async () => {
  let calls = 0;
  const fakeFetch = async (input: string) => {
    calls++;
    if (input.includes('allorigins.win/raw')) return new Response(PAGE, { status: 200 });
    throw new Error('CORS blocked');
  };
  const { html, via } = await fetchHtml('https://example.com/movie/one', fakeFetch as never);
  assert.equal(via, 'AllOrigins');
  assert.ok(html.includes('Movie One'));
  assert.ok(calls >= 2);
});

test('client crawl discovers, dedupes, extracts matched only', async () => {
  const pages: Record<string, string> = {
    'https://example.com/': '<html><body><a href="/movie/one">1</a><a href="/movie/one">dup</a><a href="/about">a</a></body></html>',
    'https://example.com/movie/one': PAGE,
    'https://example.com/about': '<html><body>About page with enough text to pass the tiny-response check......</body></html>',
  };
  const fakeFetch = async (input: string) => {
    const url = decodeURIComponent(input.replace('https://api.allorigins.win/raw?url=', ''));
    if (input.includes('allorigins') && pages[url]) return new Response(pages[url], { status: 200 });
    throw new Error('blocked');
  };
  const handle = crawlClient({
    seeds: ['https://example.com/'], urlPatterns: ['/movie'],
    fields: [{ id: '1', name: 'Title', type: 'og', expression: 'title' }],
    maxPages: 10, maxDepth: 2, concurrency: 2, delayMs: 0,
    sameHostOnly: true, respectRobots: false, includeSeeds: false,
  }, () => {}, fakeFetch as never);
  const job = await handle.done;
  assert.equal(job.status, 'done');
  assert.equal(job.extracted, 1);
  assert.equal(job.rows[0].Title, 'Movie One');
  assert.ok(matchesUrl('https://x.com/watch/1', ['/watch']));
});
