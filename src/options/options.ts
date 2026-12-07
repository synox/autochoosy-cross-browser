import { ACTIVITY_KEY, api, type ActivityEntry } from '../shared/api';
import { MAX_PATTERNS, SETTINGS_KEY, sanitizeSettings, type Settings } from '../shared/settings';
import { parsePatternList } from '../shared/patterns';
import { createRouter } from '../shared/router';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

const enabled = el<HTMLInputElement>('enabled');
const label = el<HTMLInputElement>('label');
const outgoing = el<HTMLTextAreaElement>('outgoing');
const exclusions = el<HTMLTextAreaElement>('exclusions');
const catchNavigations = el<HTMLInputElement>('catchNavigations');
const statusEl = el<HTMLElement>('status');
const errorsEl = el<HTMLUListElement>('errors');
const testUrl = el<HTMLInputElement>('testUrl');
const testResult = el<HTMLElement>('testResult');
const activityEl = el<HTMLUListElement>('activity');

let saved: Settings = sanitizeSettings(undefined);

function render(settings: Settings): void {
  enabled.checked = settings.enabled;
  label.value = settings.profileLabel;
  outgoing.value = settings.outgoing.join('\n');
  exclusions.value = settings.exclusions.join('\n');
  catchNavigations.checked = settings.catchNavigations;
  document.title = settings.profileLabel
    ? `Autochoosy settings – ${settings.profileLabel}`
    : 'Autochoosy settings';
}

function showErrors(messages: string[]): void {
  errorsEl.replaceChildren(
    ...messages.map((m) => {
      const li = document.createElement('li');
      li.textContent = m;
      return li;
    }),
  );
}

async function load(): Promise<void> {
  try {
    const stored = await api.storage.local.get(SETTINGS_KEY);
    saved = sanitizeSettings(stored[SETTINGS_KEY]);
    render(saved);
  } catch {
    showErrors(['Could not read saved settings from browser storage.']);
  }
}

el<HTMLFormElement>('form').addEventListener('submit', (event) => {
  event.preventDefault();
  statusEl.textContent = '';
  const out = parsePatternList(outgoing.value, MAX_PATTERNS);
  const exc = parsePatternList(exclusions.value, MAX_PATTERNS);
  const errors = [
    ...out.errors.map((e) => `Forward list${e.line ? `, line ${e.line}` : ''}: ${e.message}`),
    ...exc.errors.map((e) => `Never-forward list${e.line ? `, line ${e.line}` : ''}: ${e.message}`),
  ];
  if (enabled.checked && errors.length === 0 && out.patterns.length === 0) {
    errors.push('Add at least one pattern to forward, or turn forwarding off.');
  }
  showErrors(errors);
  if (errors.length > 0) {
    statusEl.textContent = 'Not saved.';
    return;
  }
  const next = sanitizeSettings({
    enabled: enabled.checked,
    profileLabel: label.value,
    outgoing: out.patterns,
    exclusions: exc.patterns,
    catchNavigations: catchNavigations.checked,
  });
  api.storage.local.set({ [SETTINGS_KEY]: next }).then(
    () => {
      saved = next;
      render(next);
      statusEl.textContent = 'Saved.';
      updateTest();
    },
    () => showErrors(['Saving failed: browser storage rejected the write.']),
  );
});

function updateTest(): void {
  const value = testUrl.value.trim();
  if (!value) {
    testResult.textContent = '';
    return;
  }
  const router = createRouter(saved);
  testResult.textContent = !saved.enabled
    ? 'Forwarding is disabled for this profile.'
    : router.shouldForward(value)
      ? 'Would be handed to Choosy.'
      : 'Would open normally in this profile (no match, excluded, or not an http(s) URL).';
}
testUrl.addEventListener('input', updateTest);

const OUTCOME_TEXT: Record<ActivityEntry['outcome'], string> = {
  forwarded: 'forwarded to Choosy',
  'loop-blocked': 'BLOCKED by loop guard (opened locally)',
  error: 'launch failed',
};

async function renderActivity(): Promise<void> {
  try {
    const stored = await api.storage.session.get(ACTIVITY_KEY);
    const list = Array.isArray(stored[ACTIVITY_KEY])
      ? (stored[ACTIVITY_KEY] as ActivityEntry[])
      : [];
    activityEl.replaceChildren(
      ...list.map((a) => {
        const li = document.createElement('li');
        li.textContent = `${new Date(a.time).toLocaleTimeString()} ${OUTCOME_TEXT[a.outcome] ?? a.outcome} (${a.source}) ${a.origin}`;
        return li;
      }),
    );
  } catch {
    activityEl.replaceChildren();
  }
}

api.storage.onChanged.addListener((_changes, area) => {
  if (area === 'session') void renderActivity();
});

void api.action.setBadgeText({ text: '' });
void load().then(renderActivity);
