import { MAX_PATTERN_LENGTH, compilePattern } from './patterns';

export const MAX_PATTERNS = 50;
const MAX_LABEL_LENGTH = 40;
export const SETTINGS_KEY = 'settings';

export interface Settings {
  /** Master switch for this browser profile. Off by default so a fresh install never forwards. */
  enabled: boolean;
  /** Free-text name the user gives this profile; display only (profiles cannot be detected). */
  profileLabel: string;
  /** URLs matching any of these are handed to Choosy. */
  outgoing: string[];
  /** URLs matching any of these are never handed to Choosy, even if they match `outgoing`. */
  exclusions: string[];
  /** Also catch address-bar, redirect, middle-click and script navigations after they commit. */
  catchNavigations: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: false,
  profileLabel: '',
  outgoing: [],
  exclusions: [],
  catchNavigations: true,
};

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const p = item.trim();
    if (p.length === 0 || p.length > MAX_PATTERN_LENGTH || !compilePattern(p).ok) continue;
    out.push(p);
    if (out.length >= MAX_PATTERNS) break;
  }
  return out;
}

/** Normalises untrusted stored data; anything malformed falls back to a safe default. */
export function sanitizeSettings(raw: unknown): Settings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SETTINGS };
  const r = raw as Record<string, unknown>;
  return {
    enabled: r['enabled'] === true,
    profileLabel:
      typeof r['profileLabel'] === 'string'
        ? r['profileLabel'].trim().slice(0, MAX_LABEL_LENGTH)
        : '',
    outgoing: cleanList(r['outgoing']),
    exclusions: cleanList(r['exclusions']),
    catchNavigations: r['catchNavigations'] !== false,
  };
}
