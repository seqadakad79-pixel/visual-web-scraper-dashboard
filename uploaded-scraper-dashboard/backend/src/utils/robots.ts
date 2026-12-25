/** Tiny built-in robots.txt parser + checker.
 *  Supports `User-agent: *` (and exact agent names) with `Disallow` rules
 *  and `Crawl-delay`. Cached per origin for the lifetime of a job run. */

interface RobotsRules {
  disallow: string[];
  crawlDelayMs: number | null;
}

export class RobotsChecker {
  private cache = new Map<string, RobotsRules>();

  async isAllowed(url: string): Promise<boolean> {
    try {
      const u = new URL(url);
      const rules = await this.rulesFor(u.origin);
      if (!rules) return true;
      for (const d of rules.disallow) {
        if (d === '') continue;
        if (u.pathname.startsWith(d)) return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  async crawlDelayMs(url: string): Promise<number | null> {
    try {
      const rules = await this.rulesFor(new URL(url).origin);
      return rules?.crawlDelayMs ?? null;
    } catch {
      return null;
    }
  }

  private async rulesFor(origin: string): Promise<RobotsRules | null> {
    const cached = this.cache.get(origin);
    if (cached) return cached;
    let rules: RobotsRules = { disallow: [], crawlDelayMs: null };
    try {
      const res = await fetch(`${origin}/robots.txt`, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': 'ScraperDashboard/1.0' },
      });
      if (res.ok) {
        rules = parseRobots(await res.text());
      }
    } catch {
      // Unreachable robots.txt -> treat as fully allowed.
    }
    this.cache.set(origin, rules);
    return rules;
  }
}

export function parseRobots(text: string): RobotsRules {
  const rules: RobotsRules = { disallow: [], crawlDelayMs: null };
  let inWildcardSection = false;
  let inAnySection = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const [keyRaw, ...rest] = line.split(':');
    const key = keyRaw.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (key === 'user-agent') {
      inAnySection = true;
      inWildcardSection = value === '*' || value.toLowerCase() === 'scraperdashboard';
    } else if (key === 'disallow' && (inWildcardSection || !inAnySection)) {
      rules.disallow.push(value);
    } else if (key === 'crawl-delay' && inWildcardSection) {
      const secs = Number(value);
      if (Number.isFinite(secs) && secs > 0) rules.crawlDelayMs = secs * 1000;
    }
  }
  return rules;
}
