import { describe, expect, it } from 'vitest';
import { compilePattern, parseHttpUrl, parsePatternList } from '../shared/patterns';
import { buildChoosyUrl, createRouter } from '../shared/router';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../shared/settings';
import { GUARD_WINDOW_MS, evaluateForward } from '../shared/guard';

const settings = (over: object) =>
  sanitizeSettings({ ...DEFAULT_SETTINGS, enabled: true, ...over });

describe('patterns', () => {
  const match = (p: string, u: string) => {
    const r = compilePattern(p);
    if (!r.ok) throw new Error(r.error);
    return r.matcher(new URL(u));
  };
  it('host globs match the host only', () => {
    expect(match('stage.example.com', 'https://stage.example.com/a?x=1')).toBe(true);
    expect(match('*.example.com', 'https://stage.example.com/')).toBe(true);
    expect(match('*.example.com', 'https://example.com/')).toBe(false);
    expect(match('example.com', 'https://evil.com/?u=example.com')).toBe(false);
    expect(match('example.com', 'https://example.com.evil.com/')).toBe(false);
  });
  it('host+path globs ignore the scheme', () => {
    expect(match('example.com/admin/*', 'http://example.com/admin/users')).toBe(true);
    expect(match('example.com/admin/*', 'https://example.com/public')).toBe(false);
  });
  it('full-URL globs and regexes', () => {
    expect(match('https://example.com/*', 'https://example.com/x')).toBe(true);
    expect(match('https://example.com/*', 'http://example.com/x')).toBe(false);
    expect(match('re:^https://(stage|qa)\\.example\\.com/', 'https://qa.example.com/x')).toBe(true);
  });
  it('treats regex metacharacters in globs literally', () => {
    expect(match('a.b.com', 'https://aXb.com/')).toBe(false);
  });
  it('reports invalid patterns with line numbers', () => {
    const r = parsePatternList('good.com\n# c\nre:(\n\n', 10);
    expect(r.patterns).toEqual(['good.com']);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]?.line).toBe(3);
  });
  it('only accepts http(s) URLs', () => {
    expect(parseHttpUrl('javascript:alert(1)')).toBeNull();
    expect(parseHttpUrl('x-choosy://open/https://a.com')).toBeNull();
    expect(parseHttpUrl('https://a.com/' + 'x'.repeat(3000))).toBeNull();
  });
});

describe('router', () => {
  it('Prod forwards only Stage and vice versa', () => {
    const prod = createRouter(settings({ outgoing: ['stage.example.com'] }));
    const stage = createRouter(settings({ outgoing: ['www.example.com'] }));
    expect(prod.shouldForward('https://stage.example.com/p')).toBe(true);
    expect(prod.shouldForward('https://www.example.com/p')).toBe(false);
    expect(stage.shouldForward('https://www.example.com/p')).toBe(true);
    expect(stage.shouldForward('https://stage.example.com/p')).toBe(false);
  });
  it('is inert when disabled or empty (safe default)', () => {
    expect(createRouter(DEFAULT_SETTINGS).shouldForward('https://a.com')).toBe(false);
    expect(
      createRouter(settings({ enabled: false, outgoing: ['a.com'] })).shouldForward(
        'https://a.com',
      ),
    ).toBe(false);
    expect(createRouter(settings({ outgoing: [] })).shouldForward('https://a.com')).toBe(false);
  });
  it('exclusions win', () => {
    const r = createRouter(
      settings({ outgoing: ['*.example.com'], exclusions: ['login.example.com'] }),
    );
    expect(r.shouldForward('https://login.example.com/')).toBe(false);
    expect(r.shouldForward('https://app.example.com/')).toBe(true);
  });
  it('builds the documented Choosy URL and rejects non-http', () => {
    expect(buildChoosyUrl('https://a.com/x?y=1#z')).toBe('x-choosy://open/https://a.com/x?y=1#z');
    expect(buildChoosyUrl('file:///etc/passwd')).toBeNull();
  });
  it('sanitizes corrupt stored settings', () => {
    const s = sanitizeSettings({
      enabled: 'yes',
      outgoing: ['ok.com', 5, 're:('],
      profileLabel: 7,
    });
    expect(s.enabled).toBe(false);
    expect(s.outgoing).toEqual(['ok.com']);
    expect(s.profileLabel).toBe('');
    expect(sanitizeSettings('junk')).toEqual(DEFAULT_SETTINGS);
  });
});

describe('loop guard', () => {
  it('blocks the third forward of the same URL inside the window', () => {
    let h = {};
    const u = 'https://stage.example.com/';
    for (const t of [0, 3000]) {
      const d = evaluateForward(h, u, t);
      expect(d.allowed).toBe(true);
      h = d.history;
    }
    expect(evaluateForward(h, u, 6000).allowed).toBe(false);
  });
  it('allows again after the window and for other URLs', () => {
    const u = 'https://stage.example.com/';
    const h = { [u]: [0, 1000] };
    expect(evaluateForward(h, 'https://stage.example.com/other', 2000).allowed).toBe(true);
    expect(evaluateForward(h, u, GUARD_WINDOW_MS + 1500).allowed).toBe(true);
  });
});
