// Drives the real Data Analysis desktop application on Linux through tauri-driver.
//
//   (cd apps/data-analysis/src-tauri && npx tauri build --debug --no-bundle)
//   LITCIUS_PYTHON=/path/to/python xvfb-run -a -s '-screen 0 1440x900x24' node e2e-desktop/analysis.mjs
//
// A debug build, which may use the interpreter in LITCIUS_PYTHON (one with
// worker/requirements.txt installed); a release build only runs its bundled
// one. Needs WebKitWebDriver and tauri-driver. Nothing outside a temporary
// folder is touched. LITCIUS_BIN, TAURI_DRIVER and SHOTS override the defaults.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const bin = resolve(process.env.LITCIUS_BIN ?? join(root, 'target/debug/litcius-data-analysis'));
assert(process.env.LITCIUS_PYTHON, 'set LITCIUS_PYTHON');
const work = mkdtempSync(join(tmpdir(), 'litcius-analysis-desktop-'));
const shots = resolve(process.env.SHOTS ?? join(work, 'shots'));
const home = join(work, 'home');
const workspace = join(work, 'study');
const source = join(work, 'lift.csv');
for (const dir of [shots, home, join(work, 'runtime')]) mkdirSync(dir, { recursive: true, mode: 0o700 });
writeFileSync(source, 'alpha,cl\n-2,-0.10\n0,0.12\n2,0.33\n4,0.55\n6,0.78\n8,0.95\n');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, check, timeout = 60_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}
const pids = () => readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).map(Number);
const appPids = () => pids().filter((pid) => {
  try { return readlinkSync(`/proc/${pid}/exe`) === bin; } catch { return false; }
});
/** Workers of this run only: other runs on the computer are left alone. */
const workerPids = () => pids().filter((pid) => {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes('litcius_worker')
      && readFileSync(`/proc/${pid}/environ`, 'utf8').includes(work);
  } catch { return false; }
});

const env = {
  ...process.env, HOME: home, XDG_DATA_HOME: join(home, 'share'), XDG_CONFIG_HOME: join(home, 'config'),
  XDG_CACHE_HOME: join(home, 'cache'), XDG_RUNTIME_DIR: join(work, 'runtime'), LITCIUS_NO_OS_TRASH: '1',
  NO_AT_BRIDGE: '1', WEBKIT_DISABLE_COMPOSITING_MODE: '1',
};
const PORT = 6600 + (process.pid % 1000) * 2;
const driver = spawn(process.env.TAURI_DRIVER ?? 'tauri-driver', ['--port', String(PORT), '--native-port', String(PORT + 1)],
  { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
for (const stream of [driver.stdout, driver.stderr]) stream.on('data', (chunk) => { output += chunk; });

async function wire(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${value?.message}`);
  return value;
}
let session = null;
const js = (script, ...args) => wire('POST', `/session/${session}/execute/sync`, { script, args });
const element = async (what, script, ...args) => Object.values(await until(what, () => js(script, ...args)))[0];
const click = async (selector, text) => {
  const id = await element(`${selector} "${text}"`,
    `return [...document.querySelectorAll(arguments[0])].find((e) => e.textContent.trim().startsWith(arguments[1]) && !e.disabled) ?? null;`,
    selector, text);
  await wire('POST', `/session/${session}/element/${id}/click`, {});
};
const CONTROL = `return [...document.querySelectorAll('input, select')].find((e) =>
  (e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? '').trim().startsWith(arguments[0])) ?? null;`;
const type = async (label, text) => {
  const id = await element(`the field "${label}"`, CONTROL, label);
  await wire('POST', `/session/${session}/element/${id}/value`, { text });
};
const choose = async (label, value) => {
  await until(`the choice "${label}"`, () => js(`${CONTROL.replace('return', 'const e =')}
    if (!e || ![...e.options].some((o) => o.value === arguments[1])) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, arguments[1]);
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;`, label, value));
};
const textOf = (selector) => js('return document.querySelector(arguments[0])?.textContent ?? ""', selector);
const see = (selector) => until(selector, () => js('return !!document.querySelector(arguments[0])', selector));
const screenshot = async (name) => writeFileSync(join(shots, `analysis-${name}.png`), Buffer.from(await wire('GET', `/session/${session}/screenshot`), 'base64'));
const RESULT = '[role="region"][aria-label="Result"], section[aria-label="Result"]';
/** The predictors named in the result's table. */
const rows = () => js(`return [...(document.querySelector(arguments[0])?.querySelectorAll('tbody th') ?? [])].map((e) => e.textContent.trim())`, RESULT);
const compute = async (x, y) => {
  await choose('Predictor (x)', x);
  await choose('Response (y)', y);
  await click('button', 'Compute');
  await until(`the regression of ${y} on ${x}`, async () => (await rows()).some((r) => r === x));
};
const problems = () => js('return window.__problems');

const step = async (name, run) => {
  const started = Date.now();
  await run();
  console.log(`ok - ${name} (${Date.now() - started} ms)`);
};

try {
  await until('tauri-driver', () => wire('GET', '/status').then(() => true, () => false));

  await step('the application starts', async () => {
    session = (await wire('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: bin } } } })).sessionId;
    await until('the welcome screen', () => js('return document.body.innerText.length > 0'));
    await js(`localStorage.setItem('litcius.settings', JSON.stringify({ language: 'en' })); window.__stale = true; location.reload()`);
    await until('the reload', () => js('return !window.__stale && document.body.innerText.length > 0').catch(() => false));
    await js(`window.__problems = [];
      const note = (what) => window.__problems.push(String(what));
      addEventListener('securitypolicyviolation', (e) => note('csp ' + e.violatedDirective + ' ' + e.blockedURI));
      addEventListener('error', (e) => note(e.message));
      addEventListener('unhandledrejection', (e) => note(e.reason));
      const original = console.error;
      console.error = (...a) => { note(a.join(' ')); original.apply(console, a); };`);
    assert.equal(await js('return location.protocol'), 'tauri:');
  });

  await step('a new workspace opens', async () => {
    await click('button', 'New workspace');
    await type('Workspace folder', workspace);
    await click('[role="dialog"] button', 'Create');
    await see('nav[aria-label="Workspace contents"]');
  });

  await step('a CSV file is imported, its raw copy unchanged', async () => {
    await click('button', 'Import data');
    await type('Data file', source);
    await until('the proposed delimiter', () => js(`${CONTROL.replace('return', 'const e =')} return e?.value === ',';`, 'Delimiter'));
    await click('[role="dialog"] button', 'Import');
    await see('[role="grid"][aria-label="Data of lift"]');
    await until('a value in the grid', async () => (await textOf('[role="grid"]')).includes('-0.10'));
    assert.equal(readFileSync(join(workspace, 'data/raw/lift.csv'), 'utf8'), readFileSync(source, 'utf8'));
  });

  let worker;
  await step('the worker computes a regression', async () => {
    await click('[role="tab"]', 'Analysis');
    await click('[role="tab"]', 'Regression');
    await compute('alpha', 'cl');
    [worker] = workerPids();
    assert(worker, 'no worker process is running');
    await screenshot('regression');
  });

  await step('a killed worker is replaced', async () => {
    process.kill(worker, 'SIGKILL');
    await until('the worker to die', () => !workerPids().includes(worker));
    await compute('cl', 'alpha');
    const now = workerPids();
    assert.equal(now.length, 1, `workers: ${now}`);
    assert.notEqual(now[0], worker);
    assert.deepEqual(await problems(), []);
  });

  await step('closing the window ends the application and its worker', async () => {
    execFileSync('python3', ['-I', join(import.meta.dirname, 'close-window.py'), 'Litcius Data Analysis'], { env });
    await until('the application to exit', () => appPids().length === 0, 20_000);
    await until('the worker to exit', () => workerPids().length === 0, 10_000);
  });

  console.log(`all passed; screenshots in ${shots}`);
} catch (error) {
  console.error(error);
  if (session) {
    await screenshot('failure').catch(() => undefined);
    console.error('problems:', await problems().catch(() => 'unavailable'));
  }
  console.error(output.slice(-4000));
  console.error(`work directory kept: ${work}`);
  process.exitCode = 1;
} finally {
  if (session) await wire('DELETE', `/session/${session}`).catch(() => undefined);
  driver.kill();
  for (const pid of [...appPids(), ...workerPids()]) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ }
  }
}
