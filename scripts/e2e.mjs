// Chromium end-to-end check of dist/chrome. x-choosy:// launches are observed by wrapping
// chrome.tabs.update in the service worker; no real Choosy launch happens here.
// Set CHROMIUM_PATH to a Chromium/Chrome-for-Testing binary (branded Chrome ignores --load-extension).
import { chromium } from 'playwright';
import http from 'node:http';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const hits = [];
const server = http.createServer((req, res) => {
  hits.push(req.headers.host);
  res.setHeader('content-type', 'text/html');
  const other = req.headers.host.startsWith('localhost') ? '127.0.0.1' : 'localhost';
  const port = server.address().port;
  res.end(`<h1>${req.headers.host}</h1>
    <a id="stage" href="http://127.0.0.1:${port}/stage-page">stage link</a>
    <a id="blank" target="_blank" href="http://127.0.0.1:${port}/blank">stage blank</a>
    <a id="self" href="http://localhost:${port}/other">same-host link</a>
    <a id="spa" href="http://127.0.0.1:${port}/spa" onclick="event.preventDefault();document.title='site handler ran'">spa</a>`);
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const STAGE = `127.0.0.1:${port}`;
const stageHits = () => hits.filter((h) => h === STAGE).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const userData = join(tmpdir(), `autochoosy-e2e-${process.pid}`);
const ext = new URL('../dist/chrome', import.meta.url).pathname;
const ctx = await chromium.launchPersistentContext(userData, {
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: false,
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const extId = new URL(sw.url()).host;
const launches = () => sw.evaluate(() => globalThis.__launches.slice());
await sw.evaluate(() => {
  globalThis.__launches = [];
  const orig = chrome.tabs.update.bind(chrome.tabs);
  chrome.tabs.update = (id, props) => {
    if (props?.url?.startsWith('x-choosy://')) globalThis.__launches.push(props.url);
    return orig(id, props);
  };
});

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log(`ok - ${name}`);
};

// --- Options UI: validation errors and saving ---
const opts = await ctx.newPage();
await opts.goto(`chrome-extension://${extId}/options.html`);
await check('options shows errors for invalid patterns and does not save', async () => {
  await opts.check('#enabled');
  await opts.fill('#outgoing', 're:(\n127.0.0.1*');
  await opts.click('button[type=submit]');
  assert.match(await opts.textContent('#errors'), /line 1.*Invalid regex/s);
  assert.equal(await opts.textContent('#status'), 'Not saved.');
  const stored = await sw.evaluate(() => chrome.storage.local.get('settings'));
  assert.equal(stored.settings, undefined);
});
await check('options saves valid settings and test box reports routing', async () => {
  await opts.fill('#outgoing', `# stage only\n${STAGE}`);
  await opts.fill('#label', '<b>Prod</b>');
  await opts.click('button[type=submit]');
  assert.equal(await opts.textContent('#status'), 'Saved.');
  assert.equal(await opts.locator('#errors li').count(), 0);
  await opts.fill('#testUrl', `http://${STAGE}/x`);
  assert.match(await opts.textContent('#testResult'), /Would be handed to Choosy/);
  await opts.fill('#testUrl', `http://localhost:${port}/x`);
  assert.match(await opts.textContent('#testResult'), /normally/);
  assert.equal(await opts.locator('#label').inputValue(), '<b>Prod</b>');
});
await opts.close();

let page;
const openProd = async () => {
  // A fresh tab per check: headless Chromium has no x-choosy handler and wedges the tab after launching.
  const old = page;
  page = await ctx.newPage();
  await old?.close();
  await page.goto(`http://localhost:${port}/`);
  await sleep(300); // content script loads settings asynchronously
};

await check(
  'normal click on matching link is forwarded before navigation; page stays; site handler skipped',
  async () => {
    await openProd();
    const before = stageHits();
    await page.click('#spa');
    await sleep(300);
    assert.deepEqual(await launches(), [`x-choosy://open/http://${STAGE}/spa`]);
    assert.equal(page.url(), `http://localhost:${port}/`);
    assert.notEqual(await page.title(), 'site handler ran');
    assert.equal(stageHits(), before);
  },
);
await check('target=_blank matching link opens no tab', async () => {
  await openProd();
  const n = ctx.pages().length;
  await page.click('#blank');
  await sleep(500);
  assert.equal(ctx.pages().length, n);
  assert.equal((await launches()).at(-1), `x-choosy://open/http://${STAGE}/blank`);
});
await check('non-matching link navigates normally', async () => {
  await openProd();
  const count = (await launches()).length;
  await page.click('#self');
  await page.waitForURL(/\/other$/);
  assert.equal((await launches()).length, count);
});
await check('modified click (fallback): tab opens, is forwarded and closed', async () => {
  await openProd();
  const count = (await launches()).length;
  const opened = ctx.waitForEvent('page');
  await page.click('#stage', { modifiers: ['Shift'] });
  const popup = await opened;
  await sleep(4200);
  assert.equal((await launches()).length, count + 1);
  assert.ok(popup.isClosed(), 'tab should close when it has no history');
});
await check(
  'address-bar style navigation (fallback) is forwarded and the new tab closed',
  async () => {
    const count = (await launches()).length;
    const tab = await ctx.newPage();
    await tab.goto(`http://${STAGE}/typed`).catch(() => {});
    await sleep(4200);
    assert.equal((await launches()).length, count + 1);
    assert.ok(tab.isClosed());
  },
);
await check(
  'loop guard: 3rd forward of same URL inside the window opens locally and is flagged',
  async () => {
    await sw.evaluate(() => chrome.storage.session.clear());
    const count = (await launches()).length;
    const clickFresh = async (selector) => {
      await openProd();
      await page.click(selector);
      await sleep(400);
    };
    await clickFresh('#spa');
    await clickFresh('#spa');
    assert.equal((await launches()).length, count + 2);
    await clickFresh('#stage'); // a different URL is still allowed
    assert.equal((await launches()).length, count + 3);
    const before = stageHits();
    await clickFresh('#spa'); // 3rd forward of /spa inside the window: blocked
    assert.equal((await launches()).length, count + 3);
    const log = (await sw.evaluate(() => chrome.storage.session.get('activity'))).activity;
    assert.equal(log[0].outcome, 'loop-blocked');
    assert.equal(log[0].origin, `http://${STAGE}`); // origin only, no path
    assert.equal(await sw.evaluate(() => chrome.action.getBadgeText({})), '!');
    assert.ok(stageHits() > before, 'blocked click must fall back to a normal local navigation');
  },
);
await check('disabled profile never forwards', async () => {
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, enabled: false } });
  });
  await sleep(200);
  await openProd();
  const count = (await launches()).length;
  await page.click('#stage');
  await page.waitForURL(/stage-page$/);
  assert.equal((await launches()).length, count);
});

await ctx.close();
server.close();
rmSync(userData, { recursive: true, force: true });
console.log(`\n${passed} e2e checks passed`);
