/** URL normalisation + include/exclude pattern matching. */

export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    // Remove default ports.
    if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) {
      u.port = '';
    }
    // Sort query params.
    const params = [...u.searchParams.entries()].sort((a, b) =>
      a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]),
    );
    u.search = '';
    for (const [k, v] of params) u.searchParams.append(k, v);
    // Drop trailing slash on non-root paths.
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '');
    }
    return u.toString();
  } catch {
    return raw;
  }
}

export function resolveUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return normalizeUrl(u.toString());
  } catch {
    return null;
  }
}

/** Convert a glob to a RegExp. `*` -> [^/]*, `**` -> .*, `?` -> single char. */
export function globToRegExp(glob: string): RegExp {
  let out = '^';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i++;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('+|(){}[]^$.\\'.includes(ch)) {
      out += '\\' + ch;
    } else {
      out += ch;
    }
  }
  out += '$';
  return new RegExp(out);
}

function isRegexPattern(pattern: string): boolean {
  return pattern.length >= 2 && pattern.startsWith('/') && pattern.endsWith('/');
}

/** Test one pattern against a URL. Regex patterns test the full URL;
 *  glob patterns test the pathname, and also the full URL when the
 *  pattern contains "://" (e.g. a full-URL glob). */
export function matchesPattern(pattern: string, url: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  if (isRegexPattern(p)) {
    try {
      return new RegExp(p.slice(1, -1)).test(url);
    } catch {
      return false;
    }
  }
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url;
  }
  if (globToRegExp(p).test(pathname)) return true;
  if (p.includes('://') && globToRegExp(p).test(url)) return true;
  return false;
}

export function isDetailPage(
  url: string,
  includePatterns: string[],
  excludePatterns: string[],
): boolean {
  const included =
    includePatterns.length === 0 ||
    includePatterns.some((p) => matchesPattern(p, url));
  if (!included) return false;
  return !excludePatterns.some((p) => matchesPattern(p, url));
}
