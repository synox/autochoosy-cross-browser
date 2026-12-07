import {
  ACTIVITY_KEY,
  GUARD_KEY,
  api,
  type ActivityEntry,
  type ForwardRequest,
  type ForwardResponse,
  type ForwardSource,
} from '../shared/api';
import { evaluateForward, type ForwardHistory } from '../shared/guard';
import { parseHttpUrl } from '../shared/patterns';
import { buildChoosyUrl, createRouter } from '../shared/router';
import { SETTINGS_KEY, sanitizeSettings } from '../shared/settings';

const MAX_ACTIVITY = 20;
// Closing the tab immediately can cancel the browser's "open Choosy?" prompt.
const LEAVE_TAB_DELAY_MS = 3000;

// Serialises read-modify-write cycles on session storage.
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function loadSettings() {
  const stored = await api.storage.local.get(SETTINGS_KEY);
  return sanitizeSettings(stored[SETTINGS_KEY]);
}

async function recordActivity(entry: ActivityEntry): Promise<void> {
  const stored = await api.storage.session.get(ACTIVITY_KEY);
  const list = Array.isArray(stored[ACTIVITY_KEY]) ? (stored[ACTIVITY_KEY] as ActivityEntry[]) : [];
  await api.storage.session.set({ [ACTIVITY_KEY]: [entry, ...list].slice(0, MAX_ACTIVITY) });
}

async function checkGuard(url: string): Promise<boolean> {
  const stored = await api.storage.session.get(GUARD_KEY);
  const history = (stored[GUARD_KEY] ?? {}) as ForwardHistory;
  const decision = evaluateForward(history, url, Date.now());
  await api.storage.session.set({ [GUARD_KEY]: decision.history });
  return decision.allowed;
}

async function flagLoop(): Promise<void> {
  await api.action.setBadgeBackgroundColor({ color: '#b00020' });
  await api.action.setBadgeText({ text: '!' });
}

/** Validates, loop-guards and hands `url` to Choosy by navigating the tab to x-choosy://. */
async function forward(
  rawUrl: string,
  tabId: number,
  source: ForwardSource,
): Promise<ForwardResponse> {
  const settings = await loadSettings();
  if (!settings.enabled) return { forwarded: false, reason: 'disabled' };
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed || !createRouter(settings).shouldForward(parsed.href)) {
    return { forwarded: false, reason: 'no-match' };
  }
  const choosyUrl = buildChoosyUrl(parsed.href);
  if (!choosyUrl) return { forwarded: false, reason: 'no-match' };
  const entry = (outcome: ActivityEntry['outcome']): ActivityEntry => ({
    time: Date.now(),
    outcome,
    source,
    origin: parsed.origin,
  });

  const allowed = await serialize(() => checkGuard(parsed.href));
  if (!allowed) {
    await serialize(() => recordActivity(entry('loop-blocked')));
    await flagLoop();
    return { forwarded: false, reason: 'loop-guard' };
  }
  try {
    // The page (if any) stays put: the browser hands x-choosy:// to the OS handler.
    await api.tabs.update(tabId, { url: choosyUrl });
    await serialize(() => recordActivity(entry('forwarded')));
    return { forwarded: true };
  } catch {
    await serialize(() => recordActivity(entry('error')));
    return { forwarded: false, reason: 'launch-failed' };
  }
}

function isForwardRequest(m: unknown): m is ForwardRequest {
  return (
    typeof m === 'object' &&
    m !== null &&
    (m as ForwardRequest).type === 'autochoosy:forward' &&
    typeof (m as ForwardRequest).url === 'string'
  );
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (sender.id !== api.runtime.id || tabId === undefined || !isForwardRequest(message)) {
    return false;
  }
  forward(message.url, tabId, 'click').then(sendResponse, () =>
    sendResponse({ forwarded: false, reason: 'launch-failed' } satisfies ForwardResponse),
  );
  return true;
});

// Fallback for navigations the click interceptor cannot see (address bar, redirects,
// modified clicks, window.open, form posts, scripts). The page has already committed, so
// after forwarding the tab is returned to its pre-navigation page, or closed if there was none.
const BLANK_PAGE =
  /^(about:(blank|newtab|home)|(chrome|edge)(-search)?:\/\/(newtab|local-ntp)\b.*)$/i;
// Previous main-frame URL per tab. Held in memory only: after a service-worker restart it is unknown
// and the tab is navigated back in history instead of being closed.
const previousUrl = new Map<number, string>();

// Last page committed before the current redirect chain started, per tab.
const chainOrigin = new Map<number, string | undefined>();
const lastForwardAt = new Map<number, number>();
const tabQueue = new Map<number, Promise<void>>();
const REDIRECT_SUPPRESS_MS = 15_000;

// Returns the tab to its pre-chain page by navigating explicitly. History
// steps are unreliable here: a redirect chain (e.g. stage -> SSO -> stage)
// leaves entries that would bounce the tab straight back into the match.
// Without a usable origin, step back in history; if that fails, close the tab.
async function leaveTab(tabId: number, origin: string | undefined): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, LEAVE_TAB_DELAY_MS));
  try {
    const isHttp = origin !== undefined && /^https?:/i.test(origin);
    if (
      origin !== undefined &&
      isHttp &&
      !createRouter(await loadSettings()).shouldForward(origin)
    ) {
      lastForwardAt.set(tabId, Date.now());
      await api.tabs.update(tabId, { url: origin });
    } else if (isHttp || (origin !== undefined && BLANK_PAGE.test(origin))) {
      // The origin would itself be forwarded, or it is a blank page.
      await api.tabs.remove(tabId);
    } else {
      await api.tabs.goBack(tabId);
    }
  } catch {
    try {
      await api.tabs.remove(tabId);
    } catch {
      /* tab already gone */
    }
  }
}

api.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  const previous = previousUrl.get(details.tabId);
  previousUrl.set(details.tabId, details.url);
  const isRedirect =
    details.transitionQualifiers.includes('client_redirect') ||
    details.transitionQualifiers.includes('server_redirect');
  const backForward = details.transitionQualifiers.includes('forward_back');
  if (!isRedirect && !backForward) chainOrigin.set(details.tabId, previous);
  if (!/^https?:/i.test(details.url)) return;
  if (details.transitionType === 'reload' || backForward) return;
  // Handlers run one at a time per tab so a burst of commits (redirect
  // chains, SSO bounces) is judged against the first forward, not raced.
  const run = (tabQueue.get(details.tabId) ?? Promise.resolve()).then(async () => {
    const sinceForward = Date.now() - (lastForwardAt.get(details.tabId) ?? 0);
    if (sinceForward < REDIRECT_SUPPRESS_MS) return;
    const settings = await loadSettings();
    if (!settings.catchNavigations) return;
    const result = await forward(details.url, details.tabId, 'navigation');
    if (!result.forwarded) return;
    lastForwardAt.set(details.tabId, Date.now());
    api.tabs
      .sendMessage(details.tabId, { type: 'autochoosy-stop' }, { frameId: 0 })
      .catch(() => undefined);
    await leaveTab(details.tabId, chainOrigin.get(details.tabId));
  });
  tabQueue.set(
    details.tabId,
    run.catch(() => undefined),
  );
});

api.tabs.onRemoved.addListener((tabId) => {
  previousUrl.delete(tabId);
  chainOrigin.delete(tabId);
  lastForwardAt.delete(tabId);
  tabQueue.delete(tabId);
});

api.action.onClicked.addListener(() => {
  void api.action.setBadgeText({ text: '' });
  void api.runtime.openOptionsPage();
});
