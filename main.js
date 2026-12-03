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
const { normalizeDesign, designToCss, checkSize, countChanges } = require('./lib/design');

const DIR = __dirname;
const EDITOR = 'editor/editor.html';
const cssFile = () => path.join(app.getPath('userData'), 'custom.css');
// The visual editor's changes (lib/design.js): kept apart from custom.css, which stays plain CSS.
const designFile = () => path.join(app.getPath('userData'), 'custom-design.json');
const RUNTIME = fs.readFileSync(path.join(DIR, 'page', 'runtime.js'), 'utf8');
const DESIGNER = fs.readFileSync(path.join(DIR, 'page', 'designer.js'), 'utf8');
const EMPTY = normalizeDesign({});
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
let cleared = false;      // switched off: the app's own look everywhere
let design = EMPTY;       // the saved visual changes
let designing = false;    // the visual editor is open in the app's page (it previews there itself)
let designDirty = false;  // ... with unsaved changes

// This plugin's own page (the editor in the bar) is not restyled.
const filePath = wc => { try { const u = new URL(wc.getURL()); return u.protocol === 'file:' ? decodeURIComponent(u.pathname) : null; } catch { return null; } };
const isOwnPage = wc => !wc.isDestroyed() && (filePath(wc) || '').startsWith(DIR + path.sep);
// The app's own pages are local files; anything else in an app window (SSO, meetings) is someone else's.
const isAppPage = wc => !wc.isDestroyed() && ['window', 'browserView'].includes(wc.getType()) &&
  !isOwnPage(wc) && wc.getURL().startsWith('file:');
const editorPages = () => webContents.getAllWebContents().filter(isOwnPage);
// The visual editor works on the main window's page; its changes only go there.
const isMainPage = wc => isAppPage(wc) && (filePath(wc) || '').endsWith('/dist/react/index.html');

// What a page gets: custom.css (or the editor's unsaved text), and for the main page the CSS of the
// visual changes, after it so that they win.
function cssFor(wc) {
  if (cleared) return '';
  const own = preview ?? (skip ? '' : saved);
  const visual = isMainPage(wc) && !designing && !skip ? designToCss(design) : '';
  return visual ? `${own}\n${visual}` : own;
}

// Replace whatever this page has with the current CSS. Updates are queued per page: two overlapping
// updates would each insert a copy, and the copy whose key got lost could never be removed again.
function applyTo(wc) {
  if (!isAppPage(wc)) return Promise.resolve();
  const id = wc.id;
  const update = async () => {
    if (wc.isDestroyed()) return;
    const css = cssFor(wc);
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
const applyAll = () => Promise.all(webContents.getAllWebContents().map(applyTo));

// Added elements and replacements are drawn by page/runtime.js in the main page.
const inPage = code => (api ? api.app.runInPage(code) : Promise.reject(new Error('off'))).catch(() => null);
function syncRuntime() {
  if (designing) return Promise.resolve();
  const d = cleared || skip ? EMPTY : design;
  return inPage(`${RUNTIME}\n;window.__ccssRuntime.set(${JSON.stringify(d)})`);
}
const designSummary = () => ({ count: countChanges(design), designing });
const designChanged = () => { if (api) api.send('design', designSummary()); };

function loadDesign() {
  try { design = normalizeDesign(JSON.parse(fs.readFileSync(designFile(), 'utf8'))); } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[custom-css] custom-design.json:', e.message);
    design = EMPTY;
  }
}
function saveDesign(d) {
  const next = normalizeDesign(d);
  checkSize(next);
  fs.mkdirSync(path.dirname(designFile()), { recursive: true });
  const tmp = `${designFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, designFile());
  design = next;
  designChanged();
}
function clearDesign() {
  let backup = null;
  if (fs.existsSync(designFile())) { backup = `${designFile()}.bak`; fs.renameSync(designFile(), backup); }
  design = EMPTY;
  designChanged();
  return backup;
}

// The visual editor, in the app's main page. A plugin page shown in the bar covers that page, so the
// app's own screen it covered is brought back first (as clicking its entry in the bar does).
async function startDesign() {
  if (skip) throw new Error('Started with --no-custom-css: save your CSS once (or restart) before using the visual editor.');
  const main = webContents.getAllWebContents().find(isMainPage);
  if (!main) throw new Error("The app's main window is not open");
  await inPage(`(() => {
    if (!document.querySelector('.navButton.pluginNav .active')) return;
    const b = document.querySelector('.sidebar .navButton:not(.pluginNav) .icon.talk') || document.querySelector('.sidebar .navButton:not(.pluginNav)');
    if (b) (b.closest('.navButton') || b).click();
  })()`);
  designing = true;
  designDirty = false;
  await applyTo(main);  // the editor previews the visual CSS itself from now on
  await inPage(`${RUNTIME}\n;${DESIGNER}\n;window.__ccssDesigner.start(${JSON.stringify(design)}, ${designToCss})`);
  const win = BrowserWindow.fromWebContents(main) || api.app.window();
  if (win) { win.show(); win.focus(); }
  designChanged();
}
async function stopDesign() {
  await inPage('window.__ccssDesigner && window.__ccssDesigner.stop()');
  designing = false;
  designDirty = false;
  await applyAll();
  await syncRuntime();
  designChanged();
}

// Messages from the visual editor in the app's page (window.callMethod('customCssDesign', ...)).
async function onDesignRequest(p) {
  if (!p || typeof p !== 'object' || !designing) return;
  const tell = (fn, arg) => inPage(`window.__ccssDesigner && window.__ccssDesigner.${fn}(${JSON.stringify(arg)})`);
  try {
    if (p.op === 'dirty') designDirty = !!p.value;
    else if (p.op === 'save') { saveDesign(p.design); designDirty = false; await tell('saved'); }
    else if (p.op === 'close') await stopDesign();
    else if (p.op === 'download') {
      const r = await dialog.showSaveDialog(api.app.window() || undefined, {
        title: 'Download this part', defaultPath: path.join(app.getPath('downloads'), path.basename(String(p.name || 'part.html'))),
        filters: [{ name: 'Web page', extensions: ['html'] }],
      });
      if (r.canceled || !r.filePath) return;
      fs.writeFileSync(r.filePath, String(p.text || ''));
      await tell('note', `Saved to ${r.filePath}`);
    }
  } catch (e) { await tell('error', e.message); }
}

// Remove the custom CSS (kept as custom.css.bak) and show the app's default look everywhere.
async function reset() {
  let backup = null;
  if (designing) await stopDesign();
  if (fs.existsSync(cssFile())) { backup = `${cssFile()}.bak`; fs.renameSync(cssFile(), backup); }
  clearDesign();
  saved = '';
  preview = null;
  await applyAll();
  await syncRuntime();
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

const unsaved = () => (dirty && editorPages().length > 0) || (designing && designDirty);
const ask = (message, discard) => dialog.showMessageBoxSync(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], {
  type: 'question', buttons: [discard, 'Keep editing'], defaultId: 1, cancelId: 1, message,
}) === 0;

// Runs before the app's own 'before-quit' listeners; the app skips them when a quit is called off.
function beforeQuit(e) {
  if (!quitting && unsaved()) {
    if (!designDirty) api.showNavItem('editor');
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
  cleared = false;
  designing = false;
  designDirty = false;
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
  api.onAction('visual', () => startDesign().catch(e => dialog.showErrorBox('Visual editor', e.message)));
  api.app.onRequest((method, params) => { if (method === 'customCssDesign') onDesignRequest(params); });
  // A (re)loaded page has lost the layer, and the visual editor if it was open.
  api.app.onPageLoad(() => {
    if (designing) { designing = false; designDirty = false; designChanged(); applyAll(); }
    syncRuntime();
  });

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
    await syncRuntime();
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
  api.handle('design-state', () => designSummary());
  api.handle('visual', () => startDesign());
  api.handle('clear-design', async () => { if (designing) await stopDesign(); const b = clearDesign(); await applyAll(); await syncRuntime(); return b; });

  if (process.argv.includes(RESET_FLAG)) return void reset();
  try { saved = fs.readFileSync(cssFile(), 'utf8'); } catch { saved = ''; }
  loadDesign();
  applyAll();
  syncRuntime();
}

// Switched off (or the app is quitting): the app's default look comes back; custom.css stays.
function deactivate() {
  for (const undo of off.splice(0)) { try { undo(); } catch { /* page already gone */ } }
  preview = null;
  dirty = false;
  if (!quitting) {
    cleared = true;
    applyAll();
    inPage('window.__ccssDesigner && window.__ccssDesigner.stop(); window.__ccssRuntime && window.__ccssRuntime.remove()');
  }
  designing = false;
  designDirty = false;
  api = null;
}

module.exports = { activate, deactivate };
