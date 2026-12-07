// Redirect-loop guard. If Choosy sends a URL to a profile whose rules forward it straight
// back, the two profiles would ping-pong forever. Each profile counts its own recent
// forwards of the same URL and stops (navigating locally instead) after MAX_FORWARDS.

export const GUARD_WINDOW_MS = 20_000;
const MAX_FORWARDS = 2;
const MAX_TRACKED_URLS = 50;

export type ForwardHistory = Record<string, number[]>;

export interface GuardDecision {
  allowed: boolean;
  history: ForwardHistory;
}

export function evaluateForward(history: ForwardHistory, url: string, now: number): GuardDecision {
  const next: ForwardHistory = {};
  for (const [key, times] of Object.entries(history)) {
    const recent = times.filter((t) => now - t < GUARD_WINDOW_MS);
    if (recent.length > 0) next[key] = recent;
  }
  const seen = next[url] ?? [];
  if (seen.length >= MAX_FORWARDS) {
    next[url] = seen;
    return { allowed: false, history: next };
  }
  next[url] = [...seen, now];
  const keys = Object.keys(next);
  if (keys.length > MAX_TRACKED_URLS) {
    for (const k of keys.slice(0, keys.length - MAX_TRACKED_URLS)) delete next[k];
  }
  return { allowed: true, history: next };
}
