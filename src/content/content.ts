import { api, type ForwardRequest, type ForwardResponse } from '../shared/api';
import { createRouter, type Router } from '../shared/router';
import { DEFAULT_SETTINGS, SETTINGS_KEY, sanitizeSettings } from '../shared/settings';

let router: Router = createRouter(DEFAULT_SETTINGS);

function applySettings(raw: unknown): void {
  router = createRouter(sanitizeSettings(raw));
}

api.storage.local.get(SETTINGS_KEY).then(
  (stored) => applySettings(stored[SETTINGS_KEY]),
  () => undefined,
);
api.storage.onChanged.addListener((changes, area) => {
  const change = changes[SETTINGS_KEY];
  if (area === 'local' && change) applySettings(change.newValue);
});

function findLink(event: MouseEvent): Element | null {
  for (const node of event.composedPath()) {
    if (node instanceof Element && (node.localName === 'a' || node.localName === 'area')) {
      return node.hasAttribute('href') || node.hasAttribute('xlink:href') ? node : null;
    }
  }
  return null;
}

function resolveHref(link: Element): string | null {
  const attr = link.getAttribute('href') ?? link.getAttribute('xlink:href');
  if (attr === null) return null;
  try {
    return new URL(attr, document.baseURI).href;
  } catch {
    return null;
  }
}

async function handOff(href: string, link: Element): Promise<void> {
  let response: ForwardResponse | undefined;
  try {
    response = (await api.runtime.sendMessage({
      type: 'autochoosy:forward',
      url: href,
    } satisfies ForwardRequest)) as ForwardResponse | undefined;
  } catch {
    response = undefined;
  }

  if (response?.forwarded) return;
  // Not forwarded (loop guard, settings changed, launch failure): perform the click normally.
  window.open(href, link.getAttribute('target') || '_self');
}

// Capture phase on window runs before page handlers, so SPA routers cannot swallow the click.
window.addEventListener(
  'click',
  (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = findLink(event);
    if (!link || link.hasAttribute('download')) return;
    const href = resolveHref(link);
    if (!href || !router.shouldForward(href)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void handOff(href, link);
  },
  true,
);

// The background asks the top frame to halt loading once its URL was handed
// to Choosy, so the page stops loading and redirecting in this profile.
api.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== api.runtime.id || window !== window.top) return;
  if ((message as { type?: unknown } | null)?.type === 'autochoosy-stop') window.stop();
});
