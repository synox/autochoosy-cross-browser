// Pattern language for routing rules (one per line in the options page):
//   - `re:<regex>`          JavaScript regex tested against the full URL.
//   - contains `://`        glob (`*` wildcard) against the full URL.
//   - contains `/`, no `://` glob against host+path+query+hash (scheme ignored).
//   - otherwise             glob against the host (including port) only.
// Globs are anchored and case-insensitive. Patterns are never evaluated as code.

const MAX_URL_LENGTH = 2048;
export const MAX_PATTERN_LENGTH = 500;

export type Matcher = (url: URL) => boolean;
export type CompileResult = { ok: true; matcher: Matcher } | { ok: false; error: string };

const escapeRegExp = (s: string): string => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

function globToRegExp(glob: string): RegExp {
  const body = glob.split(/\*+/).map(escapeRegExp).join('.*');
  return new RegExp(`^${body}$`, 'i');
}

export function compilePattern(raw: string): CompileResult {
  const pattern = raw.trim();
  if (!pattern) return { ok: false, error: 'Pattern is empty.' };
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { ok: false, error: `Pattern is longer than ${MAX_PATTERN_LENGTH} characters.` };
  }
  if (pattern.startsWith('re:')) {
    const source = pattern.slice(3);
    if (!source) return { ok: false, error: 'Regex after "re:" is empty.' };
    try {
      const re = new RegExp(source);
      return { ok: true, matcher: (url) => re.test(url.href) };
    } catch (e) {
      return { ok: false, error: `Invalid regex: ${e instanceof Error ? e.message : 'unknown'}` };
    }
  }
  const re = globToRegExp(pattern);
  if (pattern.includes('://')) return { ok: true, matcher: (url) => re.test(url.href) };
  if (pattern.includes('/')) {
    return { ok: true, matcher: (url) => re.test(url.host + url.pathname + url.search + url.hash) };
  }
  return { ok: true, matcher: (url) => re.test(url.host) };
}

export interface ParsedList {
  patterns: string[];
  errors: { line: number; message: string }[];
}

/** Parses textarea content: one pattern per line, blank lines and `#` comments ignored. */
export function parsePatternList(text: string, maxPatterns: number): ParsedList {
  const patterns: string[] = [];
  const errors: ParsedList['errors'] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const result = compilePattern(trimmed);
    if (!result.ok) errors.push({ line: i + 1, message: result.error });
    else patterns.push(trimmed);
  });
  if (patterns.length > maxPatterns) {
    errors.push({ line: 0, message: `At most ${maxPatterns} patterns are allowed.` });
  }
  return { patterns, errors };
}

/** Returns a URL only for http(s) strings of sane length; otherwise null. */
export function parseHttpUrl(value: string): URL | null {
  if (value.length > MAX_URL_LENGTH) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function compileAll(patterns: readonly string[]): Matcher[] {
  const matchers: Matcher[] = [];
  for (const p of patterns) {
    const r = compilePattern(p);
    if (r.ok) matchers.push(r.matcher);
  }
  return matchers;
}
