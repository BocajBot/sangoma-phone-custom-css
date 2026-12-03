// Custom CSS for Sangoma Phone: a plugin for the unofficial builds (sangoma-phone-linux).
//
// The user's stylesheet, <userData>/custom.css (~/.config/Sangoma Phone/custom.css), is injected into
// every local app page (title bar, main view, call pane, queue summary...) and re-applied after
// reloads. Pages from the web that the app shows (single sign-on, meetings) are left alone.
// "Custom CSS" in the app's navigation bar (or Plugins → Custom CSS… in the ☰, tray and Mac menus)
// opens an editor inside the main window, like the app's own pages. It previews changes live, loads a
// .css file, and offers to copy or save a commented template and the app's own default CSS.
//
// Back to the default look if a stylesheet breaks things (each moves custom.css to custom.css.bak):
//   editor: Reset to default   tray menu: Plugins → Reset look to default
//   command line: --reset-custom-css (works while the app is running, too)
//   --no-custom-css starts once without applying it.
// Switching the plugin off takes the CSS away; custom.css itself stays where it is.
'use strict';
const { app, BrowserWindow, dialog, clipboard, webContents } = require('electron');
const fs = require('fs');
const path = require('path');
const { collectRules, defaultCssDocument, templateFor } = require('./lib/format');

const DIR = __dirname;
const EDITOR = 'editor/editor.html';
const cssFile = () => path.join(app.getPath('userData'), 'custom.css');
const RESET_FLAG = '--reset-custom-css', SKIP_FLAG = '--no-custom-css';
const MAX_CSS_BYTES = 2 * 1024 * 1024;
const BRUSH = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4l6 6-8.5 8.5a3 3 0 0 1-4.2 0l-1.8-1.8a3 3 0 0 1 0-4.2z"/><path d="M6.5 13.5L4 20l6.5-2.5"/></svg>';

// Ready-made themes: presets/<id>.css, named by their "Preset: <name>" line or file name.
const PRESETS = path.join(DIR, 'presets');
function presets() {
  let files = [];
  try { files = fs.readdirSync(PRESETS).filter(f => f.endsWith('.css')).sort(); } catch { /* none */ }
  return files.map(f => {
    const head = fs.readFileSync(path.join(PRESETS, f), 'utf8').slice(0, 2000);
    const name = (/Preset:\s*(.+)/.exec(head) || [])[1] || f.replace(/\.css$/, '').replace(/[-_]+/g, ' ');
    return { id: f.replace(/\.css$/, ''), name: name.trim() };
  });
}
const preset = id => {
  if (!presets().some(p => p.id === id)) throw new Error('no such preset');
  return fs.readFileSync(path.join(PRESETS, `${id}.css`), 'utf8');
};
const template = () => templateFor(process.platform, fs.readFileSync(path.join(DIR, 'template.css'), 'utf8'));
// Sections of the default-CSS document, in this order.
const WINDOWS = [
  ['dist/react/index.html', 'Main window'],
  ['electron/static/index.html', 'Window frame and title bar'],
  ['dist/react/callPane.html', 'Call pane'],
  ['dist/react/queueSummary.html', 'Queue summary window'],
  ['electron/static/meet.html', 'Meeting window'],
];

let api = null;
let saved = '';          // contents of custom.css
let skip = process.argv.includes(SKIP_FLAG); // safe mode for this run
let preview = null;      // unsaved editor text being previewed live, or null
let dirty = false;       // the editor has unsaved changes
let quitting = false;
const inserted = new Map(); // webContents id -> keys returned by insertCSS
const pending = new Map(); // webContents id -> queue, so updates to one page never overlap
let off = [];             // undoes what activate() hooked up

// This plugin's own page (the editor in the bar) is not restyled.
const filePath = wc => { try { const u = new URL(wc.getURL()); return u.protocol === 'file:' ? decodeURIComponent(u.pathname) : null; } catch { return null; } };
const isOwnPage = wc => !wc.isDestroyed() && (filePath(wc) || '').startsWith(DIR + path.sep);
// The app's own pages are local files; anything else in an app window (SSO, meetings) is someone else's.
const isAppPage = wc => !wc.isDestroyed() && ['window', 'browserView'].includes(wc.getType()) &&
  !isOwnPage(wc) && wc.getURL().startsWith('file:');
const editorPages = () => webContents.getAllWebContents().filter(isOwnPage);

// Replace whatever this page has with the current CSS. Updates are queued per page: two overlapping
// updates would each insert a copy, and the copy whose key got lost could never be removed again.
function applyTo(wc, css = preview ?? (skip ? '' : saved)) {
  if (!isAppPage(wc)) return Promise.resolve();
  const id = wc.id;
  const update = async () => {
    if (wc.isDestroyed()) return;
    const keys = inserted.get(id) || [];
    inserted.set(id, []);
    for (const key of keys) await wc.removeInsertedCSS(key).catch(() => {}); // stale after a reload: harmless
    if (!css.trim() || wc.isDestroyed()) return;
    const key = await wc.insertCSS(css).catch(() => null);
    if (key) (inserted.get(id) || inserted.set(id, []).get(id)).push(key);
  };
  const next = (pending.get(id) || Promise.resolve()).then(update, update);
  pending.set(id, next);
  return next;
}
const applyAll = css => Promise.all(webContents.getAllWebContents().map(wc => applyTo(wc, css)));

// Remove the custom CSS (kept as custom.css.bak) and show the app's default look everywhere.
async function reset() {
  let backup = null;
  if (fs.existsSync(cssFile())) { backup = `${cssFile()}.bak`; fs.renameSync(cssFile(), backup); }
  saved = '';
  preview = null;
  await applyAll();
  if (api) api.send('reset', backup);
  return backup;
}

// The app's own styles, read from its open windows (its CSS lives inside the JavaScript bundles).
async function defaultCss() {
  const windows = [];
  for (const wc of webContents.getAllWebContents()) {
    if (!isAppPage(wc)) continue;
    const file = filePath(wc) || '';
    const found = await wc.executeJavaScript(`(${collectRules})()`).catch(() => null);
    if (!found || !(found.rules.length || found.external.length)) continue;
    const i = WINDOWS.findIndex(([suffix]) => file.endsWith(suffix));
    windows.push({ order: i < 0 ? WINDOWS.length : i, title: i < 0 ? path.basename(file) : WINDOWS[i][1], ...found });
  }
  windows.sort((a, b) => a.order - b.order);
  return defaultCssDocument({ version: app.getVersion(), windows });
}

const unsaved = () => dirty && editorPages().length > 0;
const ask = (message, discard) => dialog.showMessageBoxSync(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], {
  type: 'question', buttons: [discard, 'Keep editing'], defaultId: 1, cancelId: 1, message,
}) === 0;

// Runs before the app's own 'before-quit' listeners; the app skips them when a quit is called off.
function beforeQuit(e) {
  if (!quitting && unsaved()) {
    api.showNavItem('editor');
    if (!ask('Quit and discard your unsaved CSS changes?', 'Quit and discard')) { e.preventDefault(); return; }
  }
  quitting = true;
}

// The editor is an entry of the app's bar, like the app's own pages: the bar is there once signed in.
const openEditor = () => api.showNavItem('editor');

function hook(target, event, fn, how = 'on') {
  target[how](event, fn);
  off.push(() => target.removeListener(event, fn));
}

function watchPage(wc) {
  const onReady = () => applyTo(wc); // a (re)load drops inserted CSS
  const onGone = () => { inserted.delete(wc.id); pending.delete(wc.id); };
  wc.on('dom-ready', onReady);
  wc.once('destroyed', onGone);
  off.push(() => { if (!wc.isDestroyed()) { wc.removeListener('dom-ready', onReady); wc.removeListener('destroyed', onGone); } });
}

function activate(pluginApi) {
  // Builds before plugin API 4 have Custom CSS built in: two of it would fight over the same file.
  if (!(pluginApi.hostVersion >= 4)) throw new Error('needs a Sangoma Phone build with plugin API 4 or later (older builds have Custom CSS built in)');
  api = pluginApi;
  quitting = false;
  skip = process.argv.includes(SKIP_FLAG);
  for (const wc of webContents.getAllWebContents()) watchPage(wc);
  hook(app, 'web-contents-created', (_e, wc) => watchPage(wc));
  hook(app, 'second-instance', (_e, argv) => { if (argv.includes(RESET_FLAG)) reset(); });
  hook(app, 'before-quit', beforeQuit, 'prependListener');

  // custom.css edited outside the app (an editor, a script): apply it right away, no restart.
  const onFile = () => {
    let text;
    try { text = fs.readFileSync(cssFile(), 'utf8'); } catch { text = ''; }
    if (text === saved) return;
    saved = text;
    applyAll();
  };
  fs.watchFile(cssFile(), { interval: 1000 }, onFile);
  off.push(() => fs.unwatchFile(cssFile(), onFile));

  // An automatic restart for an update waits while there are unsaved changes.
  api.app.holdRestart(unsaved);

  api.addNavItem({ id: 'editor', label: 'Custom CSS', file: EDITOR, icon: BRUSH, position: 'bottom' });
  api.onAction('open', openEditor);
  api.onAction('reset', reset);

  api.handle('dirty', value => { dirty = !!value; });
  api.handle('state', () => ({ css: saved, file: cssFile(), skipped: skip }));
  api.handle('template', () => template());
  api.handle('presets', () => presets());
  api.handle('preset', id => preset(String(id)));
  api.handle('default-css', () => defaultCss());
  api.handle('preview', css => { preview = String(css); return applyAll(); });
  api.handle('save', async css => {
    fs.mkdirSync(path.dirname(cssFile()), { recursive: true });
    fs.writeFileSync(cssFile(), String(css));
    saved = String(css);
    preview = null;
    skip = false;
    await applyAll();
    return cssFile();
  });
  api.handle('revert', async () => { preview = null; await applyAll(); return saved; });
  api.handle('reset', () => reset());
  api.handle('open-file', async () => {
    const r = await dialog.showOpenDialog(api.app.window() || undefined, {
      title: 'Load a CSS file', properties: ['openFile'],
      filters: [{ name: 'CSS', extensions: ['css'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    if (fs.statSync(r.filePaths[0]).size > MAX_CSS_BYTES) throw new Error('That file is too large to be a stylesheet (over 2 MB).');
    return fs.readFileSync(r.filePaths[0], 'utf8');
  });
  api.handle('save-file', async (text, name) => {
    const r = await dialog.showSaveDialog(api.app.window() || undefined, {
      title: 'Save CSS', defaultPath: path.join(app.getPath('downloads'), path.basename(String(name))),
      filters: [{ name: 'CSS', extensions: ['css'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(text));
    return r.filePath;
  });
  api.handle('copy', text => { clipboard.writeText(String(text)); });

  if (process.argv.includes(RESET_FLAG)) return void reset();
  try { saved = fs.readFileSync(cssFile(), 'utf8'); } catch { saved = ''; }
  applyAll();
}

// Switched off (or the app is quitting): the app's default look comes back; custom.css stays.
function deactivate() {
  for (const undo of off.splice(0)) { try { undo(); } catch { /* page already gone */ } }
  preview = null;
  dirty = false;
  if (!quitting) applyAll('');
  api = null;
}

module.exports = { activate, deactivate };
