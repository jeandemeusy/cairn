#!/usr/bin/env node
/**
 * Visual audit of the studio: every look at every width.
 *
 *   CAIRN_COOKIE='cairn_session=<token>' node scripts/audit-ui.mjs http://localhost:3000
 *   node scripts/audit-ui.mjs http://localhost:3000 --cookie 'cairn_session=<token>'
 *   node scripts/audit-ui.mjs <url> --shots ./shots     also save a screenshot of each page
 *   node scripts/audit-ui.mjs <url> --dashboard my-slug  dashboard to open (default: the first)
 *
 * The cookie is the one `POST /api/v1/auth/login` sets (the `cairn_session`
 * name, `__Host-cairn_session` in production builds). Needs a Chromium-based
 * browser: set CHROME_BIN to its executable if it is not found in the usual
 * places. No dependency is installed; it speaks the DevTools protocol itself.
 *
 * Looks: editorial light, editorial dark, neubrutal. Widths: 1400, 900, 420.
 * Pages: home, dashboards, a dashboard in view and in edit mode, queries, one
 * query, settings (cards, runs, lists, bundles), guide, login.
 *
 * Fails (exit 1) on:
 *  - horizontal page overflow (document.scrollWidth > innerWidth);
 *  - in the neubrutal look, any rounded corner on a button, input, card, menu
 *    or dialog (that look is square throughout).
 * Reports, without failing, controls under 32px high or wide at 420px.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LOOKS = [
  { name: 'light', style: 'editorial', theme: 'light' },
  { name: 'dark', style: 'editorial', theme: 'dark' },
  { name: 'neubrutal', style: 'neubrutal', theme: 'light' },
];
const WIDTHS = [1400, 900, 420];
const SETTLE_MS = 3000;

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args[at + 1];
};
const base = (args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? '').replace(/\/$/, '');
const cookie = flag('cookie') ?? process.env.CAIRN_COOKIE;
const shots = flag('shots');
const only = { look: flag('look'), width: flag('width'), page: flag('page') };
if (!base || !cookie) {
  console.error('usage: CAIRN_COOKIE=cairn_session=<token> node scripts/audit-ui.mjs <base-url> [--shots dir] [--dashboard slug]');
  process.exit(2);
}

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Helium.app/Contents/MacOS/Helium',
  '/Applications/Arc.app/Contents/MacOS/Arc',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const chrome = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!chrome) {
  console.error('no Chromium-based browser found; set CHROME_BIN');
  process.exit(2);
}

const headers = { cookie };
const firstSlug = async (path, key) => {
  const res = await fetch(`${base}${path}`, { headers });
  if (!res.ok) throw new Error(`${path}: ${res.status} (is the cookie valid?)`);
  return (await res.json())[key]?.[0]?.slug;
};
const dashboard = flag('dashboard') ?? (await firstSlug('/api/v1/dashboards', 'dashboards'));
const query = await firstSlug('/api/v1/queries', 'queries');

const PAGES = [
  ['home', '/'],
  ['dashboards', '/dashboards'],
  ...(dashboard
    ? [
        ['dashboard', `/dashboards/${dashboard}`],
        ['dashboard-edit', `/dashboards/${dashboard}?edit=1`],
      ]
    : []),
  ['queries', '/queries'],
  ...(query ? [['query', `/queries/${query}`]] : []),
  ['settings', '/settings'],
  ['settings-runs', '/settings/runs'],
  ['settings-lists', '/settings/lists'],
  ['settings-bundles', '/settings/bundles'],
  ['guide', '/guide'],
  ['login', '/login', { signedOut: true }],
];

/** Runs in the page: what is wrong with this render. */
function inspect(square, narrow) {
  const found = { overflow: null, radius: [], small: [] };
  const root = document.documentElement;
  if (root.scrollWidth > window.innerWidth) {
    const culprits = [...document.body.querySelectorAll('*')]
      .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
      .filter((el) => !el.closest('[data-audit-ok]'))
      .slice(0, 4)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
    found.overflow = `scrollWidth ${root.scrollWidth} > ${window.innerWidth} (${culprits.join(', ')})`;
  }
  const name = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
  // A bare element is named by its nearest classed ancestor.
  const label = (el) => {
    const own = name(el);
    if (own.includes('.')) return own;
    const parent = el.parentElement?.closest('[class]');
    return parent ? `${parent.tagName.toLowerCase()}.${String(parent.className).trim().split(/\s+/)[0]} > ${own}` : own;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };
  if (square) {
    const selector = 'button, input:not([type=checkbox]):not([type=radio]), select, textarea, [role=menu], [role=dialog], [role=listbox], [class*=card], [class*=menu], [class*=popover]';
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
      if (radii.some((r) => parseFloat(r) > 0)) found.radius.push(`${label(el)} ${radii[0]}`);
    }
  }
  if (narrow) {
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, [role=button], [role=menuitem]')) {
      if (!visible(el)) continue;
      // A link inside a sentence is exempt, as in WCAG's target-size rule.
      if (el.matches('a') && getComputedStyle(el).display === 'inline') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 32 || r.width < 32) found.small.push(`${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  return found;
}

const profile = mkdtempSync(join(tmpdir(), 'cairn-audit-'));
const proc = spawn(
  chrome,
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--disable-gpu', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const wsUrl = await new Promise((resolve, reject) => {
  let buffer = '';
  proc.stderr.on('data', (chunk) => {
    buffer += chunk;
    const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) resolve(match[1]);
  });
  proc.on('exit', () => reject(new Error('browser exited early')));
  setTimeout(() => reject(new Error('browser did not start')), 20000);
});

const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
let nextId = 0;
const pending = new Map();
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  const waiter = pending.get(message.id);
  if (!waiter) return;
  pending.delete(message.id);
  if (message.error) waiter.reject(new Error(message.error.message));
  else waiter.resolve(message.result);
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

let failures = 0;
const notes = [];
try {
  const origin = new URL(base);
  for (const look of LOOKS.filter((l) => !only.look || l.name === only.look)) {
    for (const width of WIDTHS.filter((w) => !only.width || w === Number(only.width))) {
      for (const [name, path, options] of PAGES.filter(([n]) => !only.page || n === only.page)) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const call = (method, params) => send(method, params, sessionId);
        try {
          await call('Page.enable');
          await call('Network.enable');
          const [pair] = options?.signedOut ? [] : [cookie.split(/=(.*)/s)];
          if (pair) await call('Network.setCookies', { cookies: [{ name: pair[0], value: pair[1], url: origin.origin }] });
          await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
          await call('Page.addScriptToEvaluateOnNewDocument', {
            source: `try{localStorage.setItem('cairn:style',${JSON.stringify(look.style)});localStorage.setItem('cairn:theme',${JSON.stringify(look.theme)})}catch(e){}`,
          });
          await call('Page.navigate', { url: `${base}${path}` });
          await new Promise((r) => setTimeout(r, SETTLE_MS));
          const evaluated = await call('Runtime.evaluate', {
            expression: `(${inspect.toString()})(${look.style === 'neubrutal'}, ${width <= 420})`,
            returnByValue: true,
          });
          const found = evaluated.result.value;
          const where = `${look.name} ${width}px ${name}`;
          if (found.overflow) {
            failures++;
            console.log(`FAIL ${where}: horizontal overflow ${found.overflow}`);
          }
          if (found.radius.length) {
            failures++;
            const unique = [...new Set(found.radius)];
            console.log(`FAIL ${where}: rounded in neubrutal: ${unique.slice(0, 6).join('; ')}${unique.length > 6 ? ` (+${unique.length - 6})` : ''}`);
          }
          if (found.small.length) {
            const unique = [...new Set(found.small)];
            notes.push(`note ${where}: ${unique.length} control(s) under 32px: ${unique.slice(0, flag('all-small') === undefined ? 5 : 999).join('; ')}`);
          }
          if (shots) {
            mkdirSync(shots, { recursive: true });
            const { data } = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            writeFileSync(join(shots, `${look.name}-${width}-${name}.png`), Buffer.from(data, 'base64'));
          }
        } finally {
          await send('Target.closeTarget', { targetId }).catch(() => {});
        }
      }
    }
  }
} finally {
  ws.close();
  const closed = new Promise((resolve) => proc.once('exit', resolve));
  proc.kill();
  await closed;
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // A temp directory the browser was still writing to; the OS clears it.
  }
}

for (const note of notes) console.log(note);
console.log(failures ? `${failures} failing page(s).` : 'No overflow, no rounded corners in neubrutal.');
process.exit(failures ? 1 : 0);
