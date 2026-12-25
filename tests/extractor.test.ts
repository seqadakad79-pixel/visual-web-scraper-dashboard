import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractRow, matchesUrl, normalizeUrl, discoverLinks } from '../server/extractor.ts';
import type { FieldRule } from '../server/types.ts';

const html = `<!doctype html><html><head>
<title>Sample Title</title>
<meta name="description" content="A description">
<meta property="og:title" content="OG Title">
<meta property="og:image" content="/thumb.jpg">
<script type="application/ld+json">{"@type":"VideoObject","name":"LD Name","duration":"PT10M30S","uploadDate":"2026-01-02","author":{"name":"Model One"}}</script>
<script>var playerConfig = {"sources":[{"file":"https://cdn3.servisehost.com/v/abc_720p.mp4"}]}; window.videoData = {url:"https://cdn1.example.com/x.mp4", views: 12345};</script>
</head><body>
<h1 class="title">Heading Title</h1>
<div class="tags"><a>Alpha</a><a>Beta</a><a>Alpha</a></div>
<div class="model"><a>Model One</a><a>Model Two</a></div>
<div class="categories"><a>Drama</a><a>Action</a></div>
<span class="views">9,876 views</span>
<video poster="/poster.jpg"><source src="/media/movie_720p.mp4"></video>
<a href="/movie/123">watch</a><a href="https://other.example/video/9">ext</a>
</body></html>`;

const fields: FieldRule[] = [
  { id: '1', name: 'Title', type: 'css', expression: 'h1.title' },
  { id: '2', name: 'OG Title', type: 'og', expression: 'title' },
  { id: '3', name: 'Description', type: 'meta', expression: 'description' },
  { id: '4', name: 'Thumbnail URL', type: 'og', expression: 'image' },
  { id: '5', name: 'Duration', type: 'jsonld', expression: 'duration' },
  { id: '6', name: 'Upload Date', type: 'jsonld', expression: 'uploadDate' },
  { id: '7', name: 'Tags', type: 'css', expression: '.tags a', multiple: true, separator: ', ' },
  { id: '8', name: 'Model Name', type: 'css', expression: '.model a', multiple: true, separator: ', ' },
  { id: '9', name: 'Category', type: 'xpath', expression: "//div[@class='categories']/a", multiple: true, separator: ' | ' },
  { id: '10', name: 'Video URL', type: 'regex', expression: 'https:\\/\\/cdn\\d+\\.servisehost\\.com\\/[^"\'\\s,]+_720p\\.mp4', regexGroup: 0 },
  { id: '11', name: 'Source File', type: 'attribute', expression: 'video source', attribute: 'src' },
  { id: '12', name: 'JS URL', type: 'jsvar', expression: 'videoData.url' },
  { id: '13', name: 'Views', type: 'css', expression: '.views' },
];

test('extracts all rule types, dedupes multi values, resolves relative URLs', () => {
  const row = extractRow(html, 'https://example.com/movie/123', fields);
  assert.equal(row['Title'], 'Heading Title');
  assert.equal(row['OG Title'], 'OG Title');
  assert.equal(row['Description'], 'A description');
  assert.equal(row['Thumbnail URL'], 'https://example.com/thumb.jpg');
  assert.equal(row['Duration'], 'PT10M30S');
  assert.equal(row['Upload Date'], '2026-01-02');
  assert.equal(row['Tags'], 'Alpha, Beta');
  assert.equal(row['Model Name'], 'Model One, Model Two');
  assert.equal(row['Category'], 'Drama | Action');
  assert.equal(row['Video URL'], 'https://cdn3.servisehost.com/v/abc_720p.mp4');
  assert.equal(row['Source File'], 'https://example.com/media/movie_720p.mp4');
  assert.equal(row['JS URL'], 'https://cdn1.example.com/x.mp4');
  assert.equal(row['Views'], '9,876 views');
  assert.equal(row['Source URL'], 'https://example.com/movie/123');
});

test('url pattern matching: substrings and regex', () => {
  assert.equal(matchesUrl('https://x.com/movie/1', ['/movie', '/video']), true);
  assert.equal(matchesUrl('https://x.com/about', ['/movie']), false);
  assert.equal(matchesUrl('https://x.com/watch?v=9', ['/watch\\?v=\\d+']), true);
  assert.equal(matchesUrl('https://x.com/anything', []), true);
});

test('normalize + discover links dedupe', () => {
  assert.equal(normalizeUrl('/movie/1/?utm_source=a#frag', 'https://x.com'), 'https://x.com/movie/1');
  const links = discoverLinks(html, 'https://example.com/');
  assert.ok(links.includes('https://example.com/movie/123'));
  assert.ok(links.includes('https://other.example/video/9'));
});
