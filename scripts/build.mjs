// Bundles the extension and writes per-browser builds to dist/<browser>/ plus zips in dist/.
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const browsers = ['chrome', 'firefox', 'edge'];

rmSync(dist, { recursive: true, force: true });

const entries = {
  content: 'src/content/content.ts',
  background: 'src/background/background.ts',
  options: 'src/options/options.ts',
};

function manifest(browser) {
  const base = {
    manifest_version: 3,
    name: 'Autochoosy (cross-browser)',
    version: pkg.version,
    description:
      'Automatically send matching links to Choosy so they open in another browser profile.',
    icons: { 16: 'icons/16.png', 48: 'icons/48.png', 128: 'icons/128.png' },
    permissions: ['storage', 'webNavigation'],
    action: { default_title: 'Autochoosy settings' },
    options_ui: { page: 'options.html', open_in_tab: true },
    content_scripts: [
      {
        matches: ['http://*/*', 'https://*/*'],
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
      },
    ],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
  };
  if (browser === 'firefox') {
    return {
      ...base,
      background: { scripts: ['background.js'] },
      // Firefox treats MV3 host access as optional unless declared; content scripts need it.
      host_permissions: ['http://*/*', 'https://*/*'],
      browser_specific_settings: {
        gecko: {
          id: 'autochoosy-cross-browser@localhost',
          strict_min_version: '128.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    };
  }
  return {
    ...base,
    background: { service_worker: 'background.js' },
    minimum_chrome_version: '110',
  };
}

for (const browser of browsers) {
  const out = join(dist, browser);
  mkdirSync(join(out, 'icons'), { recursive: true });
  await build({
    entryPoints: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, join(root, v)])),
    outdir: out,
    bundle: true,
    format: 'iife',
    target: ['chrome110', 'firefox128'],
    minify: false,
    logLevel: 'warning',
  });
  cpSync(join(root, 'src/options/options.html'), join(out, 'options.html'));
  cpSync(join(root, 'src/options/options.css'), join(out, 'options.css'));
  cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
  cpSync(
    join(root, 'LICENSE.upstream-autochoosy.txt'),
    join(out, 'LICENSE.upstream-autochoosy.txt'),
  );
  cpSync(join(root, 'assets/icons'), join(out, 'icons'), { recursive: true });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest(browser), null, 2) + '\n');

  const files = {};
  const walk = (dir, prefix = '') => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, `${prefix}${name}/`);
      else
        files[`${prefix}${name}`] = [
          new Uint8Array(readFileSync(p)),
          { mtime: new Date('2020-01-01') },
        ];
    }
  };
  walk(out);
  writeFileSync(join(dist, `autochoosy-${browser}-${pkg.version}.zip`), zipSync(files));
}
console.log(`Built ${browsers.join(', ')} -> ${dist}`);
