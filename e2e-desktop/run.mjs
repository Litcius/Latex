// Drives the real desktop application on Linux through tauri-driver.
//
//   npm run build
//   cargo build -p litcius-devserver
//   cargo build --release -p litcius-tex --features webview-console,mock-github,tauri/custom-protocol
//   xvfb-run -a -s '-screen 0 1440x900x24' npm run e2e:desktop
//
// Needs WebKitWebDriver, tauri-driver (cargo install tauri-driver), TeX, xdotool,
// dbus-daemon and gnome-keyring. GitHub is the development server's fake, the
// keyring is a throwaway one on a private bus and xdg-open is replaced, so
// nothing leaves the computer or touches the user's own data.
// LITCIUS_BIN, DEVSERVER, TAURI_DRIVER and SHOTS override the defaults.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const bin = resolve(process.env.LITCIUS_BIN ?? join(root, 'target/release/litcius-tex'));
const driverBin = process.env.TAURI_DRIVER ?? 'tauri-driver';
const devserverBin = resolve(process.env.DEVSERVER ?? join(root, 'target/debug/litcius-devserver'));
const work = mkdtempSync(join(tmpdir(), 'litcius-desktop-'));
const shots = resolve(process.env.SHOTS ?? join(work, 'shots'));
const data = join(work, 'data');
const home = join(work, 'home');
const project = join(work, 'paper');
const source = join(project, 'main.tex');
for (const dir of [shots, data, home]) mkdirSync(dir, { recursive: true });
cpSync(join(root, 'templates/article'), project, { recursive: true });
writeFileSync(join(data, 'recent.json'), JSON.stringify([{ root: project, name: 'paper', openedAt: '2026-01-01T00:00:00Z' }]));

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, check, timeout = 30_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/** Processes running the application binary under test. */
const appPids = () => readdirSync('/proc').filter((pid) => {
  try { return /^\d+$/.test(pid) && readlinkSync(`/proc/${pid}/exe`) === bin; } catch { return false; }
}).map(Number);

// Stands in for the system browser and records what it was asked to open.
const tools = join(work, 'tools');
const opened = join(work, 'opened.txt');
const runtime = join(work, 'runtime');
for (const dir of [tools, runtime]) mkdirSync(dir, { mode: 0o700 });
writeFileSync(join(tools, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
chmodSync(join(tools, 'xdg-open'), 0o755);

const helpers = [];
/** Starts a helper and resolves with the first output line matching `pattern`. */
function helper(command, args, env, pattern, input) {
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  helpers.push(child);
  child.stdin.end(input);
  if (!pattern) return null;
  return new Promise((done, failed) => {
    let text = '';
    child.stdout.on('data', (chunk) => {
      text += chunk;
      const match = text.match(pattern);
      if (match) done(match);
    });
    child.on('error', failed);
    child.on('exit', (code) => failed(new Error(`${command} exited with ${code}: ${text}`)));
  });
}

const base = {
  ...process.env, HOME: home, XDG_DATA_HOME: join(home, 'share'), XDG_CONFIG_HOME: join(home, 'config'),
  XDG_CACHE_HOME: join(home, 'cache'), XDG_RUNTIME_DIR: runtime, PATH: `${tools}:${process.env.PATH}`,
};
const [bus] = await helper('dbus-daemon', ['--session', '--nofork', '--print-address'], base, /^unix:.*$/m);
base.DBUS_SESSION_BUS_ADDRESS = bus;
helper('gnome-keyring-daemon', ['--foreground', '--unlock', '--components=secrets'], base, null, 'test-password');
const fake = helper(devserverBin, ['--mock-github', '--token', 't', '--data-dir', join(work, 'fake')], base,
  /mock github api=(\S+) git=(\S+)[\s\S]*ready on (\S+)/);
const [, githubApi, githubGit, devserver] = await fake;

let output = '';
// Every line with when and during which step it appeared.
const startedAt = Date.now();
let current = 'start';
// Set while a page is being torn down, by a reload or by closing.
let leaving = false;
// A reply to the previous page can still arrive shortly after a reload, on a slow machine.
const LATE = 10_000;
let reloadedAt = -Infinity;
const journal = [];
const env = {
  ...base, LITCIUS_TEST_GITHUB_API: githubApi, LITCIUS_TEST_GITHUB_GIT: githubGit, LITCIUS_DATA_DIR: data, LITCIUS_NO_OS_TRASH: '1',
  NO_AT_BRIDGE: '1', WEBKIT_DISABLE_COMPOSITING_MODE: '1',
};
const PORT = 4500 + (process.pid % 1000) * 2;
const driver = spawn(driverBin, ['--port', String(PORT), '--native-port', String(PORT + 1)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
for (const stream of [driver.stdout, driver.stderr]) {
  // A chunk may end in the middle of a line, which is labelled where it began.
  let rest = '', label = '';
  stream.on('data', (chunk) => {
    output += chunk;
    for (const [i, part] of String(chunk).split('\n').entries()) {
      if (i > 0) {
        if (rest.trim()) journal.push(`${label} ${rest}`);
        rest = '';
      }
      if (part && !rest) label = `[${((Date.now() - startedAt) / 1000).toFixed(2)}s, ${current}${leaving ? ', leaving' : Date.now() - reloadedAt < LATE ? ', reloaded' : ''}]`;
      rest += part;
    }
  });
}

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
const exists = (selector) => js('return !!document.querySelector(arguments[0])', selector);
const see = (selector) => until(selector, () => exists(selector));
const textOf = async (selector) => (await js('return document.querySelector(arguments[0])?.textContent ?? ""', selector)).replace(/\u00a0/g, ' ');
/** A real (user-activating) click: WebKit refuses the clipboard to scripted ones. */
async function clickText(selector, text) {
  const element = await until(`${selector} "${text}"`, () => js(
    `return [...document.querySelectorAll(arguments[0])].find((e) => e.textContent.trim().includes(arguments[1]) && !e.disabled) ?? null;`,
    selector, text));
  await wire('POST', `/session/${session}/element/${Object.values(element)[0]}/click`, {});
}
const screenshot = async (name) => writeFileSync(join(shots, `${name}.png`), Buffer.from(await wire('GET', `/session/${session}/screenshot`), 'base64'));

const CTRL = '\uE009', HOME_KEY = '\uE011', END = '\uE010', DOWN = '\uE015', ENTER = '\uE007';
/** Each item is text typed key by key, or an array pressed as a chord. */
async function keys(...sequence) {
  const actions = [];
  for (const item of sequence) {
    if (Array.isArray(item)) {
      for (const key of item) actions.push({ type: 'keyDown', value: key });
      for (const key of [...item].reverse()) actions.push({ type: 'keyUp', value: key });
    } else {
      for (const key of item) actions.push({ type: 'keyDown', value: key }, { type: 'keyUp', value: key });
    }
  }
  await wire('POST', `/session/${session}/actions`, { actions: [{ type: 'key', id: 'kb', actions }] });
}

/** Records CSP violations, errors and worker activity from here on. */
const observe = (late = 0) => js(`
  window.__seen = { problems: [], workers: [], replies: 0 };
  // Says which command a failed IPC request carried.
  const fetching = window.fetch;
  window.fetch = (url, options) => fetching(url, options).catch((e) => {
    if (String(url).startsWith('ipc:')) console.log('litcius-ipc-failed ' + url + ' ' + e);
    throw e;
  });
  const since = Date.now();
  const late = (what) => arguments[0] && Date.now() - since < arguments[0] && what.startsWith("[TAURI] Couldn't find callback id");
  const note = (kind, what) => { if (!late(what)) window.__seen.problems.push(kind + ': ' + what); };
  addEventListener('securitypolicyviolation', (e) => note('csp', e.violatedDirective + ' ' + e.blockedURI));
  addEventListener('error', (e) => note('error', e.message));
  addEventListener('unhandledrejection', (e) => note('rejection', String(e.reason) + ' @ ' + String(e.reason?.stack).slice(0, 600)));
  for (const level of ['error', 'warn']) {
    const original = console[level];
    console[level] = (...a) => { note(level, a.map((x) => x?.stack ? x + ' @ ' + x.stack.slice(0, 600) : String(x)).join(' ')); original.apply(console, a); };
  }
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url, options) {
      super(url, options);
      window.__seen.workers.push(String(url));
      this.addEventListener('message', () => window.__seen.replies++);
      this.addEventListener('error', (e) => note('worker', e.message));
    }
  };`, late);
const problems = () => js('return window.__seen.problems');

async function launch() {
  const created = await wire('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: bin } } } });
  session = created.sessionId;
  await see('#recent');
  await observe();
}
const openProject = async () => {
  await clickText('button', 'paper');
  await see('.monaco-editor .view-lines');
  await until('the file to load', async () => (await textOf('.monaco-editor .view-lines')).includes('documentclass'));
};
const endSession = async () => {
  leaving = true;
  await wire('DELETE', `/session/${session}`).catch(() => undefined);
  session = null;
  await until('the application to exit', () => appPids().length === 0);
  leaving = false;
};
const focusEditor = () => js('(document.querySelector(".monaco-editor textarea") ?? document.querySelector(".monaco-editor .native-edit-context")).focus()');
async function typeAfterTitle(text) {
  const line = readFileSync(source, 'utf8').split('\n').findIndex((l) => l.includes('\\maketitle')) + 1;
  assert(line > 0);
  await focusEditor();
  await keys([CTRL, HOME_KEY], DOWN.repeat(line - 1), [END], [ENTER], text);
}
const settings = (patch) => js(`const s = JSON.parse(localStorage.getItem('litcius.settings') ?? '{}');
  localStorage.setItem('litcius.settings', JSON.stringify({ ...s, ...arguments[0] }))`, patch);
const reload = async () => {
  leaving = true;
  await js('window.__stale = true; location.reload()');
  await until('the reload', () => js('return !window.__stale && !!document.querySelector("#recent")').catch(() => false));
  leaving = false;
  reloadedAt = Date.now();
  await observe(LATE);
};
const onDisk = (text) => readFileSync(source, 'utf8').includes(text);
/** Whether any file under the data directory holds `text`. */
const inDataDir = (text) => {
  try { return execFileSync('grep', ['-rl', text, data]).length > 0; } catch { return false; }
};

/** Calls an operation of the fake GitHub. */
async function github(name, args) {
  const response = await fetch(`${devserver}/rpc/${name}`, {
    method: 'POST', body: JSON.stringify(args), headers: { 'x-litcius-token': 't' },
  });
  const value = await response.json();
  if (!response.ok) throw new Error(`${name}: ${value.message}`);
  return value;
}
const xdo = (...args) => execFileSync('xdotool', args, { env, encoding: 'utf8' }).trim();
/** Types an absolute path into the native file chooser with this title. */
async function answerDialog(title, path, replace = false) {
  const window = await until(`the "${title}" dialog`, () => {
    try { return xdo('search', '--onlyvisible', '--name', `^${title}$`).split('\n')[0]; } catch { return null; }
  });
  await sleep(1000);
  xdo('windowfocus', '--sync', window);
  // "/" opens the location entry; keys typed while it appears are lost.
  if (replace) xdo('key', 'ctrl+a'); // a save dialog starts with a suggested name
  xdo('type', '/');
  await sleep(700);
  xdo('type', '--delay', '20', path.slice(1));
  await sleep(500);
  xdo('key', 'Return');
  // The first Return can be taken by the path completion popup. Look only after
  // waiting: a Return sent once the dialog has gone would press Browse again.
  const gone = () => {
    try { xdo('search', '--onlyvisible', '--name', `^${title}$`); return false; } catch { return true; }
  };
  let tries = 0;
  await until(`the "${title}" dialog to close`, async () => {
    await sleep(2000);
    if (gone()) return true;
    if (++tries <= 3) xdo('key', 'Return');
    return false;
  });
}
/** Runs a Tauri command directly and reports how it ended. */
const invoke = (command, args) => wire('POST', `/session/${session}/execute/async`, {
  script: `const done = arguments[arguments.length - 1];
    window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(() => done('ok'), (e) => done('refused: ' + JSON.stringify(e)));`,
  args: [command, args],
});
const keyringHolds = () => {
  try {
    return execFileSync('secret-tool', ['search', 'service', 'dev.litcius.tex.test'], { env, encoding: 'utf8', stdio: 'pipe' }).includes('secret = ');
  } catch { return false; }
};
const closeProjectAndReload = async () => {
  await reload();
  await see('#recent');
};

const step = async (name, run) => {
  const started = Date.now();
  current = name;
  await run();
  console.log(`ok - ${name} (${Date.now() - started} ms)`);
};

try {
  await until('tauri-driver', () => wire('GET', '/status').then(() => true, () => false));

  await step('the UI loads and violations are observable', async () => {
    await launch();
    assert.equal(await js('return location.protocol'), 'tauri:');
    // Positive control: an injected inline script and a remote request must be refused.
    await js(`const s = document.createElement('script'); s.textContent = 'window.__injected = 1'; document.head.append(s);
      fetch('https://example.invalid/').catch(() => {}); console.log('litcius-console-probe');`);
    await until('the CSP to report', async () => (await problems()).filter((p) => p.startsWith('csp')).length >= 2);
    assert.equal(await js('return window.__injected ?? null'), null);
    assert((await problems()).some((p) => p.startsWith('csp: connect-src')), 'the remote request was not refused');
    await until('the webview console on stdout', () => output.includes('litcius-console-probe'), 5_000);
    await js('window.__seen.problems.length = 0');
    output = '';
    journal.length = 0;
  });

  await step('a recent project opens, Monaco accepts typing and its worker answers', async () => {
    await settings({ theme: 'light' });
    await reload();
    await openProject();
    await typeAfterTitle('Typed in the desktop app.');
    await until('the text in the editor', async () => (await textOf('.monaco-editor .view-lines')).includes('Typed in the desktop app.'));
    await until('a worker reply', () => js('return window.__seen.workers.length > 0 && window.__seen.replies > 0'));
  });

  await step('autosave writes to disk', async () => {
    await until('main.tex on disk', () => onDisk('Typed in the desktop app.'));
  });

  await step('compiling renders the PDF through PDF.js', async () => {
    await clickText('button', 'Compile');
    await until('the build', async () => (await textOf('[data-testid="build-status"]')).includes('Build success'), 120_000);
    await see('.pdf-page canvas');
    await until('the text layer', async () => (await textOf('.pdf-view .textLayer')).includes('Introduction'));
    await until('ink on the canvas', () => js(`const c = document.querySelector('.pdf-page canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && d[i] < 100) dark++; return dark > 500;`));
    await sleep(500);
    await screenshot('light');
  });

  await step('no CSP violation, error or warning so far', async () => {
    assert.deepEqual(await problems(), []);
  });

  await step('dark theme', async () => {
    await settings({ theme: 'dark' });
    await reload();
    await openProject();
    await clickText('button', 'Compile');
    await see('.pdf-page canvas');
    await sleep(1500);
    await screenshot('dark');
    assert.deepEqual(await problems(), []);
  });

  await step('closing the window flushes unsaved text and exits', async () => {
    await typeAfterTitle('Flushed on close.');
    // Text that never reached the editor would look like text lost on closing.
    await until('the text in the editor', async () => (await textOf('.monaco-editor .view-lines')).includes('Flushed on close.'), 1_000);
    const before = await textOf('.status-bar');
    assert(!onDisk('Flushed on close.'), 'already autosaved, so closing proves nothing');
    leaving = true;
    execFileSync('python3', ['-I', join(import.meta.dirname, 'close-window.py'), 'Litcius TeX'], { env });
    await until('the process to exit', () => appPids().length === 0, 20_000);
    assert(onDisk('Flushed on close.'), `lost on closing; the status bar said "${before}", a recovery copy ${inDataDir('Flushed on close.') ? 'exists' : 'does not exist'}, the file is:\n${readFileSync(source, 'utf8').slice(0, 1500)}`);
    await endSession();
  });

  await step('kill -9 with unsaved text, then recovery on relaunch', async () => {
    await launch();
    await settings({ autosave: false, theme: 'light' });
    await reload();
    await openProject();
    await typeAfterTitle('Survives a crash.');
    await until('the recovery copy', () => inDataDir('Survives a crash.'), 10_000);
    assert(!onDisk('Survives a crash.'));
    for (const pid of appPids()) process.kill(pid, 'SIGKILL');
    await endSession();

    await launch();
    await openProject();
    await until('the recovery dialog', async () => (await textOf('[role="dialog"]')).includes('Unsaved changes found'));
    await until('the diff against the disk copy', async () => (await textOf('[role="dialog"] .monaco-diff-editor')).includes('Survives a crash.'));
    await until('the diff worker to mark the change', () => exists('[role="dialog"] .line-insert, [role="dialog"] .char-insert'), 10_000);
    await screenshot('recovery');
    await clickText('[role="dialog"] button', 'Restore recovered text');
    await until('the restored buffer', async () => (await textOf('[data-testid="save-state"]')).includes('unsaved'));
    await focusEditor();
    await keys([CTRL, 's']);
    await until('the recovered text on disk', () => onDisk('Survives a crash.'));
    assert.deepEqual(await problems(), []);
    await endSession();
  });

  await step('native file dialogs: export a ZIP, import it, open a folder', async () => {
    await launch();
    await openProject();
    const zip = join(work, 'exported.zip');
    await keys([CTRL, '\uE008', 'p']);
    await see('[role="dialog"] input');
    await keys('Export project as ZIP', [ENTER]);
    await answerDialog('Export project as ZIP', zip, true);
    await until('the ZIP', () => existsSync(zip));

    await closeProjectAndReload();
    const imports = join(work, 'imports');
    mkdirSync(imports);
    await clickText('button', 'Import Overleaf ZIP');
    await clickText('[role="dialog"] button', 'Browse');
    await answerDialog('Choose the ZIP file', zip);
    await until('the ZIP path', () => js('return [...document.querySelectorAll("[role=dialog] input")].some((i) => i.value.endsWith("exported.zip"))'));
    const browse = await js('return [...document.querySelectorAll("[role=dialog] button")].filter((b) => b.textContent.includes("Browse"))[1]');
    await wire('POST', `/session/${session}/element/${Object.values(browse)[0]}/click`, {});
    await answerDialog('Choose where to create the project', imports);
    await until('the folder path', () => js('return [...document.querySelectorAll("[role=dialog] input")].some((i) => i.value.endsWith("imports"))'));

    await closeProjectAndReload();
    const folder = join(work, 'chosen');
    cpSync(join(root, 'templates/article'), folder, { recursive: true });
    await clickText('button', 'Open folder');
    await answerDialog('Open a project folder', folder);
    await until('the chosen project', async () => (await textOf('.monaco-editor .view-lines')).includes('documentclass'));
    assert.deepEqual(await problems(), []);
    await endSession();
  });

  await step('open_external passes web links on and refuses everything else', async () => {
    await launch();
    assert.equal(await invoke('open_external', { url: 'https://example.org/page' }), 'ok');
    await until('xdg-open', () => existsSync(opened) && readFileSync(opened, 'utf8').includes('https://example.org/page'));
    for (const url of ['file:///etc/passwd', '/usr/bin/true', 'smb://host/share']) {
      assert.match(await invoke('open_external', { url }), /^refused.*invalidInput/, url);
    }
    assert.match(await invoke('plugin:opener|open_url', { url: 'https://example.org/' }), /^refused/);
    assert.equal(readFileSync(opened, 'utf8').trim().split('\n').length, 1);
  });

  await step('GitHub device sign-in opens the browser and fills the keyring', async () => {
    await github('mockGithubDevice', { outcome: 'pending' });
    await clickText('button', 'Sync with GitHub');
    await clickText('button', 'Sign in with GitHub');
    await clickText('button', 'Open GitHub');
    await until('the verification page', () => readFileSync(opened, 'utf8').includes('/login/device'));
    await github('mockGithubDevice', { outcome: 'authorized' });
    await until('the account', async () => (await textOf('.welcome-github')).includes('Signed in to GitHub as'));
    assert(!(await textOf('.welcome-github')).includes('No credential store'));
    assert(keyringHolds(), 'the token is not in the keyring');
    await endSession();
  });

  await step('the sign-in survives a restart; connect, save and sync', async () => {
    await launch();
    await until('the stored account', async () => (await textOf('.welcome-github')).includes('Signed in to GitHub as'));
    await openProject();
    await clickText('[data-testid="sync-state"]', 'Not on GitHub');
    await clickText('button', 'Connect to GitHub');
    await clickText('[role="dialog"] button', 'Create repository and upload');
    await until('synced', async () => (await textOf('[data-testid="sync-state"]')).startsWith('Synced'), 60_000);
    const first = await github('mockGithubRead', { repo: 'paper' });
    assert.equal(first.private, true);
    assert(first.files['main.tex'].includes('documentclass'));
    await typeAfterTitle('Pushed by the desktop app.');
    await keys([CTRL, 's']);
    await until('the push', async () => (await github('mockGithubRead', { repo: 'paper' })).files['main.tex'].includes('Pushed by the desktop app.'), 60_000);
    await screenshot('github');
    assert.deepEqual(await problems(), []);
  });

  await step('signing out empties the keyring', async () => {
    await closeProjectAndReload();
    await clickText('button', 'Sign out');
    await until('the keyring to empty', () => !keyringHolds());
    await endSession();
  });

  await step('a request cut off by a reload runs once', async () => {
    await launch();
    await openProject();
    const { id } = (await wire('POST', `/session/${session}/execute/sync`, {
      script: `return window.__TAURI_INTERNALS__.invoke('rpc', { name: 'projectOpen', args: { root: arguments[0] } })`,
      args: [project],
    }));
    const copies = () => readdirSync(project).filter((n) => n.startsWith('references')).length;
    let resent = 0;
    // Without the request id, most of the immediate reloads copy twice.
    for (const [n, delay] of [0, 0, 0, 0, 0, 0, 1, 2, 3].entries()) {
      const before = copies();
      const mark = journal.length;
      leaving = true;
      await js(`const [id, requestId, delay] = arguments;
        window.__stale = true;
        window.__TAURI_INTERNALS__.invoke('rpc', { name: 'fsDuplicate', args: { projectId: id, path: 'references.bib' }, requestId });
        setTimeout(() => location.reload(), delay);`, id, `probe-${n}`, delay);
      await until('the reload', () => js('return !window.__stale && !!document.querySelector("#recent")').catch(() => false));
      await sleep(500);
      leaving = false;
      assert(copies() - before <= 1, `copied ${copies() - before} times`);
      resent += journal.slice(mark).some((l) => l.includes('IPC custom protocol failed')) ? 1 : 0;
    }
    console.log(`  (resent by Tauri in ${resent} of 9 reloads)`);
    await endSession();
  });

  // Notices about a request cut off by a page going away: that it failed (from
  // `observe`), that Tauri resends it, and that the reply reached the next page.
  // Only these, only then; the last one also just after a reload.
  const expected = (l) => (l.includes(', leaving]') && (
    l.endsWith('CONSOLE LOG litcius-ipc-failed ipc://localhost/rpc TypeError: Load failed') ||
    l.endsWith('CONSOLE WARN IPC custom protocol failed, Tauri will now use the postMessage interface instead TypeError: Load failed')))
    || (/, (leaving|reloaded)\]/.test(l) && /CONSOLE WARN \[TAURI\] Couldn't find callback id \d+\. This might happen when the app is reloaded while Rust is running an asynchronous operation\.$/.test(l));
  const logged = journal.filter((l) => !expected(l)).filter((l) => /Content Security Policy|Refused to|Uncaught|CONSOLE.*(ERROR|WARN)|Could not create web worker/i.test(l));
  assert.deepEqual(logged, [], 'webview console');
  console.log(`all passed; screenshots in ${shots}`);
} catch (error) {
  console.error(error);
  if (session) {
    await screenshot('failure').catch(() => undefined);
    console.error('problems:', await problems().catch(() => 'unavailable'));
  }
  try { execFileSync('import', ['-window', 'root', join(shots, 'failure-screen.png')], { env }); } catch { /* ImageMagick is optional */ }
  console.error(journal.slice(-40).join('\n'));
  console.error(`work directory kept: ${work}`);
  process.exitCode = 1;
} finally {
  if (session) await wire('DELETE', `/session/${session}`).catch(() => undefined);
  driver.kill();
  for (const child of helpers) child.kill();
  for (const pid of appPids()) process.kill(pid, 'SIGKILL');
}
