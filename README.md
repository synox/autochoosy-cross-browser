# Autochoosy (cross-browser)

<img src="assets/logo.svg" width="96" alt="Autochoosy logo">

> **Alpha:** this project is in an alpha testing phase. Expect rough edges and breaking changes; Firefox and Edge are not yet verified at runtime.

A Manifest V3 extension for **Chrome, Edge and Firefox** that sends matching links to
[Choosy](https://choosy.app/api) on a **normal click**, so Choosy's rules can open them in a different
browser or profile (an "Air Traffic Control" workflow). It uses Choosy's documented URL API,
`x-choosy://open/<web-url>`; no native helper is needed.

Adapted from [sjahu/autochoosy](https://github.com/sjahu/autochoosy) (MIT, © 2021 Stephen Humphries; see
`LICENSE.upstream-autochoosy.txt`). Rewritten for MV3 with click interception, per-profile settings,
loop protection and Chromium support.

## How it works

Install the extension in each browser profile involved and configure each one separately. A profile
forwards only the URL patterns *you* list for it: Prod forwards Stage, Stage forwards Prod. Choosy decides
the destination; this extension cannot see which profile it runs in (the label is just a note to yourself).

1. A content script catches plain left-clicks on links in the capture phase, before the page's own
   handlers or navigation, and asks the background worker to forward matching URLs.
2. The worker re-validates the URL, applies a loop guard, then navigates the tab to `x-choosy://open/<url>`.
   The original page stays where it is.
3. Fallback (optional, on by default): navigations the click path cannot see are caught once the page commits
   via `webNavigation`; the URL is forwarded and the tab returns to the page it came from (or is closed if that was a blank/new tab
   or itself matches). The tab is left alone for 3 s so the browser's "open Choosy?" prompt isn't cancelled, and
   further matching navigations in that tab are ignored for 15 s to avoid redirect-chain bounces (e.g. via SSO).

## Install

Prerequisite: Choosy installed, with rules routing the URLs to the right browser/profile.

Builds (after `pnpm install && pnpm build`) are in `dist/`:

| Browser | Folder | Zip |
|---|---|---|
| Chrome | `dist/chrome` | `dist/autochoosy-chrome-<version>.zip` |
| Edge | `dist/edge` | `dist/autochoosy-edge-<version>.zip` |
| Firefox | `dist/firefox` | `dist/autochoosy-firefox-<version>.zip` |

- **Chrome:** `chrome://extensions` → Developer mode → *Load unpacked* → `dist/chrome`. Repeat in each profile.
- **Edge:** `edge://extensions` → Developer mode → *Load unpacked* → `dist/edge` (same MV3 code as Chrome).
- **Firefox (128+; the `data_collection_permissions` key needs 140+ and is ignored by older versions):** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `dist/firefox/manifest.json`
  (removed on restart). For a permanent install use Developer Edition/Nightly/ESR with
  `xpinstall.signatures.required=false`, or sign the build (e.g. `web-ext sign --channel unlisted`; the add-on ID
  is in `scripts/build.mjs`). Accept the "all websites" access prompt; Firefox MV3 content scripts need it.
- First launch: the browser asks whether to open `x-choosy://` links with Choosy; allow it and tick "always"
  where offered. Until a handler is allowed, forwarding has no visible effect.

Then open the extension's settings (click its toolbar icon), enable forwarding and add patterns.

## Configuration

Settings are per profile, stored in `storage.local`. Forwarding is **off with no patterns by default**, so a
fresh install never forwards anything.

Patterns, one per line (`#` comments allowed):

| Pattern | Matches |
|---|---|
| `stage.example.com`, `*.stage.example.com` | host (and port) only; `*` is a wildcard |
| `example.com/admin/*` | host + path + query + hash, any scheme |
| `https://example.com/*` | full URL |
| `re:^https://(stage\|qa)\.example\.com/` | JavaScript regex against the full URL |

Globs are anchored and case-insensitive. An optional *never forward* list overrides the forward list. Invalid
patterns are rejected with line-numbered errors, and saving is blocked until fixed. The settings page includes a
URL tester and a recent-activity list (origins only, kept in memory for the browser session).

Example: in the Prod profile forward `stage.example.com`; in the Stage profile forward `www.example.com`.

Choosy rules: a "begins with" rule that ends in `/` (for example `https://stage.example.com/`) may not match a
root URL that reaches Choosy without the trailing slash, so Choosy falls through to its default browser. Use the
rule without the trailing slash, or test with `open "x-choosy://open/https://stage.example.com"`.

## Boundaries and known limitations

- **Loops.** If the profile Choosy opens the link in also forwards that URL, it bounces back. Keep destination
  profiles' patterns disjoint. Safety net: each profile stops forwarding a URL after 2 forwards within 20 s,
  opens it locally instead, and shows a `!` badge and a "BLOCKED" activity entry. A few hops can still occur first.
- **Plain left-click only** takes the pre-navigation path (links, image maps, `target=_blank`, shadow DOM,
  iframes, Enter on a focused link). Links with `download` are left alone.
- **Everything else is a fallback after the page commits:** address bar, bookmarks, middle/modifier/context-menu
  opens, redirects, `window.open`, `location = …`, form submits. The request to the matching page is already made
  from *this* profile (that site's cookies are sent, the page may flash) before the tab goes back or closes.
  Turn the fallback off in settings if that is unacceptable.
- **Not intercepted:** SPA `pushState`/hash route changes, back/forward and reload onto a matching URL, private
  windows unless you enable the extension there, and clicks in the first milliseconds before the content script
  has loaded settings (the fallback then catches them).
- **External-protocol prompts** are controlled by the browser; they may reappear per site/origin until "always
  allow" is chosen, and enterprise policy (e.g. Chrome/Edge `AutoLaunchProtocolsFromOrigins`) can pre-approve
  them. This project changes no browser or Choosy settings.
- If a forward is refused (loop guard, failure) the click is replayed as a normal navigation, so a link never dies.
- The destination browser/profile is entirely up to Choosy's rules.

## Privacy and permissions

Local only: no network requests, analytics, cookies, or tokens. Permissions: `storage` (settings),
`webNavigation` (fallback; browsers describe it as "read your browsing history"), and a content script on
`http(s)://*/*` (patterns are user-defined, so it cannot be narrower; it only compares link URLs with your
patterns). Firefox additionally declares the same hosts as `host_permissions`. Settings are validated on every
read; patterns are never executed as code.

## Development

```
pnpm install
pnpm build         # dist/{chrome,firefox,edge} + zips
pnpm test          # unit tests (patterns, routing, loop guard, settings)
pnpm exec playwright install chromium   # once, for the e2e test
pnpm test:e2e      # builds, then drives dist/chrome in Chromium (or set CHROMIUM_PATH to a Chromium/Chrome-for-Testing binary)
pnpm typecheck && pnpm lint && pnpm lint:ext
```

The e2e run observes `x-choosy://` launches by wrapping `tabs.update`; it does not start Choosy. Branded Chrome
ignores `--load-extension`, so use Chromium / Chrome for Testing for automation.

## Disclaimer

Independent project; not affiliated with Choosy. Derived from [autochoosy](https://github.com/sjahu/autochoosy)
(MIT, © 2021 Stephen Humphries). Licensed under MIT; see `LICENSE` and `LICENSE.upstream-autochoosy.txt`.
