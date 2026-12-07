import { compileAll, parseHttpUrl, type Matcher } from './patterns';
import type { Settings } from './settings';

export interface Router {
  /** True when this profile should hand `url` to Choosy. */
  shouldForward(url: string): boolean;
}

export function createRouter(settings: Settings): Router {
  const outgoing: Matcher[] = compileAll(settings.outgoing);
  const exclusions: Matcher[] = compileAll(settings.exclusions);
  return {
    shouldForward(value) {
      if (!settings.enabled || outgoing.length === 0) return false;
      const url = parseHttpUrl(value);
      if (!url) return false;
      if (exclusions.some((m) => m(url))) return false;
      return outgoing.some((m) => m(url));
    },
  };
}

/** Choosy API: x-choosy://open/<web-url>. `url` must already be a validated http(s) URL. */
export function buildChoosyUrl(url: string): string | null {
  const parsed = parseHttpUrl(url);
  return parsed ? `x-choosy://open/${parsed.href}` : null;
}
