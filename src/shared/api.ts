// Firefox exposes promise-based `browser`; Chromium (Chrome/Edge MV3) exposes promise-based `chrome`.
type ExtensionApi = typeof chrome;
export const api: ExtensionApi =
  (globalThis as unknown as { browser?: ExtensionApi }).browser ?? chrome;

export type ForwardSource = 'click' | 'navigation';

export interface ForwardRequest {
  type: 'autochoosy:forward';
  url: string;
}

export interface ForwardResponse {
  forwarded: boolean;
  reason?: 'disabled' | 'no-match' | 'loop-guard' | 'launch-failed';
}

export interface ActivityEntry {
  time: number;
  outcome: 'forwarded' | 'loop-blocked' | 'error';
  source: ForwardSource;
  /** Origin only; paths and queries are not recorded. */
  origin: string;
}

export const ACTIVITY_KEY = 'activity';
export const GUARD_KEY = 'guard';
