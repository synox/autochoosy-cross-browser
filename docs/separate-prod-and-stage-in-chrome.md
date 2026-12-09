# Keeping prod and stage tabs separate in Chrome

## Problem

Chrome shares cookies, local storage and login sessions across all tabs and windows of one profile. If prod
(`app.example.com`) and stage (`app-stage.example.com`) use the same identity provider or parent cookie domain, being
signed in to one can log you out of, or silently sign you into, the other. Chrome has no per-tab or per-site
isolation, so opening a stage link in a prod tab (or the reverse) mixes the two environments.

## Approach

Give each environment its own Chrome **profile**; profiles have separate cookies and storage. Then make sure links
always open in the right profile, without manual copy and paste:

1. [Choosy](https://choosy.app) decides which browser profile opens a URL.
2. Autochoosy (this extension) sends normal clicks on links for the *other* environment to Choosy.

## Setup

1. **Create two profiles** in Chrome (profile menu > Add), for example "Prod" and "Stage".
2. **Add Choosy rules** that open each environment in its profile:
   - `https://app-stage.example.com` > Chrome, Stage profile
   - `https://app.example.com` > Chrome, Prod profile

   Write "begins with" rules without a trailing `/`; Choosy may not match a root URL that has none.
3. **Install Autochoosy in both profiles** (see [README](../README.md#install)) and open its settings in each:

   | Profile | Enabled | Outgoing patterns |
   | ------- | ------- | ----------------- |
   | Prod    | on      | `app-stage.example.com` |
   | Stage   | on      | `app.example.com` |

   Each profile forwards only the *other* environment's links, so no link can bounce back and forth.
4. **Test**: click a stage link in a Prod tab. It should open in the Stage profile, and the Prod tab stays put.
   Check the activity log in the settings if it doesn't.

## Limitations

- Typing a URL in the address bar, bookmarks and redirects are not intercepted reliably; a fallback catches many of
  them, but opening them in the wrong profile can still happen. See the README's known limitations.
- If a Choosy rule sends a URL to the profile that forwards it again, the loop guard stops it after a few attempts.
  Fix the rule.
- The extension cannot detect which profile it runs in. Enable it per profile yourself.
