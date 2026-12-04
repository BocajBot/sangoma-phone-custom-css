// Runs inside the app's main page (sent by main.js): the visual editor. Point at a part of the app to
// select it, then drag it to move it, drag its handles to size it, or use the panel: colours, hide,
// replace with a picture or an HTML file, download it as HTML to modify, add text, pictures or HTML.
// Every change shows at once (a stylesheet of its own in the page, and the runtime layer); Save hands
// the design to the plugin, which keeps it and applies it from then on.
//   window.__ccssDesigner.start(design, designToCss)   window.__ccssDesigner.stop()
// It talks to the plugin with window.callMethod('customCssDesign', { op, ... }).
(() => {
  if (window.__ccssDesigner) return;
  const send = (op, data = {}) => window.callMethod && window.callMethod('customCssDesign', { op, ...data });
  const MAX_FILE = 3 * 1024 * 1024;
  const Z = 2147483600;

  let design = null, saved = '', toCss = null, sel = null, mode = 'select';
  let host = null, root = null, styleEl = null, frame = 0, hoverEl = null, drag = null;
  const undo = [];
  const $ = id => root.getElementById(id);
  const clone = o => JSON.parse(JSON.stringify(o));
  const dirty = () => JSON.stringify(design) !== saved;
  const ours = e => e.composedPath().includes(host);

  // ---- selectors ------------------------------------------------------------------------------------
  const STATE = /^(active|hover|focus|focused|selected|open|opened|disabled|checked|show|shown|hidden|visible|expanded|collapsed|dimmed|pluginNav)$/i;
  // Also classes that name a state as a suffix or prefix (panelExpanded, menuOpen, is-active): they come and go.
  const STATE_PART = /(Active|Hover|Focus(ed)?|Selected|Open(ed)?|Disabled|Checked|Shown|Hidden|Visible|Expanded|Collapsed|Dimmed)$|^(is|has)[-A-Z]/;
  const stableClass = c => /^[a-zA-Z][\w-]*$/.test(c) && !STATE.test(c) && !STATE_PART.test(c) && !/\d{3,}|[0-9a-f]{6,}/i.test(c) && !/^(css|sc|jsx)-/.test(c);
  const cssId = s => /^[a-zA-Z][\w-]*$/.test(s);
  const unique = (s, el) => { try { const all = document.querySelectorAll(s); return all.length === 1 && all[0] === el; } catch { return false; } };
  function part(e) {
    const tag = e.tagName.toLowerCase();
    const tid = e.getAttribute('data-testid');
    if (tid && !/["\\]/.test(tid)) return `${tag}[data-testid="${tid}"]`;
    if (e.id && cssId(e.id)) return `#${e.id}`;
    const cls = [...e.classList].filter(stableClass).slice(0, 3).map(c => `.${c}`).join('');
    let p = tag + cls;
    const parent = e.parentElement;
    if (parent && [...parent.children].filter(c => c !== e && c.tagName === e.tagName && (!cls || c.matches(p))).length) {
      p += `:nth-of-type(${[...parent.children].filter(c => c.tagName === e.tagName).indexOf(e) + 1})`;
    }
    return p;
  }
  function selectorFor(el) {
    const parts = [];
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      parts.unshift(part(e));
      const s = parts.join(' > ');
      if (unique(s, el)) return s;
    }
    return parts.join(' > ');
  }
  // The same selector without the position among siblings at its end: all parts of the same kind.
  const similar = s => s.replace(/:nth-of-type\(\d+\)$/, '');
  const find = s => { try { return document.querySelector(s); } catch { return null; } };
  const count = s => { try { return document.querySelectorAll(s).length; } catch { return 0; } };

  // ---- design ---------------------------------------------------------------------------------------
  const elOf = s => (design.elements[s] ||= {});
  const tidy = s => { const e = design.elements[s]; if (e && !Object.keys(e).some(k => e[k] !== undefined && e[k] !== false && e[k] !== 0)) delete design.elements[s]; };
  const addedOf = id => design.added.find(a => a.id === id);
  function change(fn) {
    undo.push(JSON.stringify(design));
    if (undo.length > 80) undo.shift();
    fn();
    if (sel && sel.type === 'el') tidy(sel.sel);
    apply();
  }
  function apply() {
    styleEl.textContent = toCss(design);
    if (window.__ccssRuntime) window.__ccssRuntime.set(design);
    send('dirty', { value: dirty() });
    panel();
  }

  // ---- what is under the pointer --------------------------------------------------------------------
  function addedAt(x, y) {
    const list = window.__ccssRuntime ? window.__ccssRuntime.items() : [];
    for (let i = list.length - 1; i >= 0; i--) { const r = list[i].rect; if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return list[i].id; }
    return null;
  }
  function appAt(x, y) {
    for (const e of document.elementsFromPoint(x, y)) if (e !== host && e !== document.documentElement && e !== document.body && !host.contains(e)) return e;
    return null;
  }
  function rectOf(s) {
    if (!s) return null;
    if (s.type === 'added') {
      const it = (window.__ccssRuntime ? window.__ccssRuntime.items() : []).find(i => i.id === s.id);
      return it ? it.rect : null;
    }
    const el = find(s.sel);
    return el ? el.getBoundingClientRect() : null;
  }

  // ---- pointer --------------------------------------------------------------------------------------
  const block = e => { if (mode === 'select' && !ours(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  function onMove(e) {
    if (drag) return dragMove(e);
    if (mode !== 'select' || ours(e)) { hoverEl = null; return; }
    hoverEl = addedAt(e.clientX, e.clientY) ? null : appAt(e.clientX, e.clientY);
  }
  function onDown(e) {
    if (mode !== 'select' || ours(e) || e.button !== 0) return;
    block(e);
    const id = addedAt(e.clientX, e.clientY);
    if (id) select({ type: 'added', id });
    else { const el = appAt(e.clientX, e.clientY); if (el) select({ type: 'el', sel: selectorFor(el) }); }
  }
  function select(s) { sel = s; panel(); }

  // Moving and sizing: dragging the selection box, or one of its handles.
  function startDrag(e, handle) {
    if (!sel || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    // A press on the box that doesn't move selects what is under it instead.
    const r = rectOf(sel);
    if (!r) return;
    const spec = sel.type === 'added' ? addedOf(sel.id) : (design.elements[sel.sel] || {});
    drag = { handle, x0: e.clientX, y0: e.clientY, moved: false, before: JSON.stringify(design),
      sx: spec.x || 0, sy: spec.y || 0, w: spec.width || r.width, h: spec.height || r.height };
  }
  function dragMove(e) {
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.moved = true;
    const t = sel.type === 'added' ? addedOf(sel.id) : elOf(sel.sel);
    const h = drag.handle;
    if (h === 'move') { t.x = Math.round(drag.sx + dx); t.y = Math.round(drag.sy + dy); }
    else {
      if (h.includes('e')) t.width = Math.max(8, Math.round(drag.w + dx));
      if (h.includes('s')) t.height = Math.max(8, Math.round(drag.h + dy));
      if (h.includes('w')) { t.width = Math.max(8, Math.round(drag.w - dx)); t.x = Math.round(drag.sx + drag.w - t.width); }
      if (h.includes('n')) { t.height = Math.max(8, Math.round(drag.h - dy)); t.y = Math.round(drag.sy + drag.h - t.height); }
    }
    styleEl.textContent = toCss(design);
    if (window.__ccssRuntime) window.__ccssRuntime.set(design);
  }
  function endDrag(e) {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved) { undo.push(d.before); apply(); return; }
    if (d.handle === 'move') {  // a click on the selection: select what is under it
      const id = addedAt(e.clientX, e.clientY);
      const el = !id && appAt(e.clientX, e.clientY);
      if (id) select({ type: 'added', id }); else if (el) select({ type: 'el', sel: selectorFor(el) });
    }
  }

  function onKey(e) {
    if (ours(e) && /^(INPUT|TEXTAREA|SELECT)$/.test((e.composedPath()[0] || {}).tagName || '')) return;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); e.stopImmediatePropagation(); doUndo(); return; }
    if (mode !== 'select') return;
    if (k === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); select(null); return; }
    if (!sel) return;
    const step = e.shiftKey ? 10 : 1;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    if (nudge) {
      e.preventDefault(); e.stopImmediatePropagation();
      change(() => { const t = sel.type === 'added' ? addedOf(sel.id) : elOf(sel.sel); t.x = (t.x || 0) + nudge[0]; t.y = (t.y || 0) + nudge[1]; });
    } else if (k === 'Delete') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (sel.type === 'added') removeAdded(sel.id); else change(() => { elOf(sel.sel).hidden = true; });
    }
  }
  function doUndo() {
    if (!undo.length) return say('Nothing to undo');
    design = JSON.parse(undo.pop());
    if (sel && sel.type === 'added' && !addedOf(sel.id)) sel = null;
    apply();
  }

  // ---- files ----------------------------------------------------------------------------------------
  // A picture (as a data: URL) or an HTML file (as text), chosen by the user.
  function pickFile() {
    return new Promise((resolve, reject) => {
      const input = $('file');
      input.value = '';
      input.onchange = () => {
        const f = input.files[0];
        if (!f) return resolve(null);
        if (f.size > MAX_FILE) return reject(new Error('That file is over 3 MB.'));
        const html = /\.html?$/i.test(f.name) || f.type === 'text/html';
        if (!html && !/^image\//.test(f.type)) return reject(new Error('Choose a picture (PNG, JPEG, GIF, WebP, SVG) or an HTML file.'));
        const reader = new FileReader();
        reader.onload = () => resolve({ kind: html ? 'html' : 'image', name: f.name, data: reader.result });
        reader.onerror = () => reject(reader.error);
        if (html) reader.readAsText(f); else reader.readAsDataURL(f);
      };
      input.click();
    });
  }

  // The selected part as a web page of its own: its HTML, and the app's rules that style it, so it
  // looks the same opened in a browser. Modify it there, then use it with "Replace with file…".
  function elementPage(el, name) {
    const nodes = [el, ...el.querySelectorAll('*')].slice(0, 4000);
    const strip = s => s.replace(/::?(before|after|placeholder|selection|marker|first-line|first-letter|-webkit-[\w-]+)(\([^)]*\))?/g, '')
      .replace(/:(hover|active|focus|focus-visible|focus-within|visited|link)\b/g, '');
    const matches = text => text.split(',').some(p => { const q = strip(p).trim() || '*'; try { return nodes.some(n => n.matches(q)); } catch { return false; } });
    const out = [];
    const walk = (rules, wrap) => {
      for (const r of rules) {
        if (r.type === 1) {  // style rule
          if (/^(:root|html|body)$/i.test(r.selectorText.trim()) ? r.style.cssText.includes('--') : matches(r.selectorText)) out.push(wrap(r.cssText));
        } else if (r.type === 5) out.push(wrap(r.cssText));  // @font-face
        else if (r.cssRules && r.conditionText !== undefined) walk(r.cssRules, t => wrap(`@${r.type === 4 ? 'media' : 'supports'} ${r.conditionText} { ${t} }`));
      }
    };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, t => t); } catch { /* not readable */ } }
    const copy = el.cloneNode(true);
    for (const [a, b] of [[el, copy], ...[...el.querySelectorAll('[src],[href]')].map((n, i) => [n, copy.querySelectorAll('[src],[href]')[i]])]) {
      if (!b) continue;
      if (a.src) b.setAttribute('src', a.src);
      if (a.href && typeof a.href === 'string') b.setAttribute('href', a.href);
    }
    const r = el.getBoundingClientRect();
    const fg = getComputedStyle(el);
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${name.replace(/[<&]/g, '')}</title>
<!-- From Sangoma Phone, made by the Custom CSS visual editor. Modify it and use it with
     "Replace with file…": it is shown at the part's size, in place of it (no scripts run). -->
<style>
html, body { margin: 0; background: transparent; }
body { font-family: ${fg.fontFamily}; font-size: ${fg.fontSize}; color: ${fg.color}; }
.ccss-frame { width: ${Math.round(r.width)}px; height: ${Math.round(r.height)}px; overflow: hidden; }
${out.join('\n')}
</style>
</head>
<body>
<div class="ccss-frame">
${copy.outerHTML}
</div>
</body>
</html>
`;
  }

  // ---- panel ----------------------------------------------------------------------------------------
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let sayTimer = null;
  function say(msg, err) {
    const s = $('status');
    if (!s) return;
    s.textContent = msg || '';
    s.className = err ? 'err' : '';
    clearTimeout(sayTimer);
    if (msg && !err) sayTimer = setTimeout(() => { s.textContent = ''; }, 5000);
  }
  const fail = e => say(String((e && e.message) || e), true);
  const colorRow = (key, label, value) => `<label class="c">${label}<input type="color" data-color="${key}" value="${value || '#000000'}"${value ? '' : ' class="unset"'}>`
    + `${value ? `<button data-uncolor="${key}" title="Back to the app's ${label.toLowerCase()}">×</button>` : ''}</label>`;
  const numRow = (label, a, b, va, vb, reset) => `<div class="row"><span class="k">${label}</span>`
    + `<input type="number" data-num="${a}" value="${va ?? ''}" placeholder="${a}"><input type="number" data-num="${b}" value="${vb ?? ''}" placeholder="${b}">`
    + (reset ? `<button data-reset="${reset}" title="Back to how the app has it">↺</button>` : '') + '</div>';

  function panel() {
    if (!root) return;
    const body = $('body');
    $('undo').disabled = !undo.length;
    $('save').disabled = !dirty();
    $('mode-select').classList.toggle('on', mode === 'select');
    $('mode-use').classList.toggle('on', mode === 'use');
    let h = '';
    if (!sel) {
      h += '<p class="hint">Point at a part of the app and click it to select it. Drag a selection to move it, '
        + 'its corners to size it; arrow keys nudge it (Shift: 10 px). "Use the app" lets you click through, '
        + 'e.g. to open another screen or a call.</p>';
    } else if (sel.type === 'el') {
      const e = design.elements[sel.sel] || {};
      const n = count(sel.sel), all = similar(sel.sel), nAll = all !== sel.sel ? count(all) : 0;
      h += `<div class="sec"><div class="k">Selected${n === 1 ? '' : ` (${n} matches)`}</div>`
        + `<textarea id="sel" rows="2" spellcheck="false" title="A CSS selector: edit it to pick something else">${esc(sel.sel)}</textarea>`
        + '<div class="row wrap"><button id="parent" title="The part this one is in">Outer part</button><button id="child" title="The first part inside this one">Inner part</button>'
        + (nAll > 1 ? `<button id="all" title="Apply changes to all ${nAll} parts of this kind">All like it (${nAll})</button>` : '')
        + '</div></div>';
      h += '<div class="sec">' + numRow('Move', 'x', 'y', e.x, e.y, 'pos') + numRow('Size', 'width', 'height', e.width, e.height, 'size') + '</div>';
      h += `<div class="sec cols">${colorRow('background', 'Background', e.background)}${colorRow('color', 'Text', e.color)}${colorRow('border', 'Border', e.border)}</div>`;
      h += '<div class="sec row wrap">'
        + `<button id="hide">${e.hidden ? 'Show it again' : 'Hide it'}</button>`
        + `<button id="replace" title="Show a picture or an HTML file in its place (it keeps working when clicked)">Replace with file…</button>`
        + (e.replace ? `<button id="unreplace" title="${esc(e.replace.name)}">Remove replacement</button>` : '')
        + '<button id="download" title="Save it as an HTML page (with its styles) to modify, then use Replace with file…">Download…</button>'
        + '<button id="reset-el">Reset all of it</button></div>';
    } else {
      const a = addedOf(sel.id);
      if (!a) { sel = null; return panel(); }
      h += `<div class="sec"><div class="k">Added ${a.kind === 'text' ? 'text' : a.kind === 'image' ? 'picture' : 'HTML'}${a.name ? `: ${esc(a.name)}` : ''}</div>`
        + (a.kind === 'text' ? `<textarea id="text" rows="3">${esc(a.text || '')}</textarea>` : '')
        + `<div class="hint">${a.anchor ? 'Placed on a part of the app: shown while that part is.' : 'Placed on the window.'}</div></div>`;
      h += '<div class="sec">' + numRow('Place', 'x', 'y', a.x, a.y) + numRow('Size', 'width', 'height', a.width, a.height) + '</div>';
      h += `<div class="sec cols">${colorRow('background', 'Background', a.background)}${a.kind === 'text' ? colorRow('color', 'Text', a.color) : ''}`
        + (a.kind === 'text' ? `<label class="c">Size<input type="number" data-num="fontSize" value="${a.fontSize ?? ''}" placeholder="14"></label>` : '') + '</div>';
      h += '<div class="sec row wrap">' + (a.kind !== 'text' ? '<button id="replace">Replace with file…</button>' : '')
        + '<button id="delete" class="danger">Delete</button></div>';
    }
    h += '<div class="sec"><div class="k">Add</div><div class="row wrap"><button id="add-text">Text</button>'
      + `<button id="add-file">Picture or HTML file…</button></div><div class="hint">${sel && sel.type === 'el' ? 'Placed on the selected part.' : 'Placed on the window.'}</div></div>`;
    const changes = [...Object.keys(design.elements).map(s => ({ type: 'el', sel: s, label: s })),
      ...design.added.map(a => ({ type: 'added', id: a.id, label: `Added ${a.kind}${a.name ? `: ${a.name}` : a.text ? `: ${a.text.slice(0, 30)}` : ''}` }))];
    if (changes.length) {
      h += `<details class="sec"${changes.length <= 6 ? ' open' : ''}><summary class="k">Changes (${changes.length})</summary><ul>`
        + changes.map((c, i) => `<li><button class="link" data-pick="${i}" title="${esc(c.label)}">${esc(c.label)}</button><button data-drop="${i}" title="Undo this change">×</button></li>`).join('')
        + '</ul></details>';
    }
    body.innerHTML = h;
    wire(changes);
  }

  function wire(changes) {
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = () => Promise.resolve().then(fn).catch(fail); };
    const target = () => (sel.type === 'added' ? addedOf(sel.id) : elOf(sel.sel));
    if (sel && sel.type === 'el') {
      const ta = $('sel');
      ta.onchange = () => { const v = ta.value.trim(); if (!v || /[{}<;@]/.test(v)) return say('That is not a usable selector', true); if (!count(v)) say('Nothing on this screen matches that (yet)'); select({ type: 'el', sel: v }); };
      on('parent', () => { const el = find(sel.sel); if (el && el.parentElement && el.parentElement !== document.body) select({ type: 'el', sel: selectorFor(el.parentElement) }); });
      on('child', () => { const el = find(sel.sel); if (el && el.firstElementChild) select({ type: 'el', sel: selectorFor(el.firstElementChild) }); });
      on('all', () => { const all = similar(sel.sel), e = design.elements[sel.sel]; if (e) change(() => { design.elements[all] = { ...e, ...design.elements[all] }; delete design.elements[sel.sel]; }); select({ type: 'el', sel: all }); });
      on('hide', () => change(() => { const e = elOf(sel.sel); e.hidden = !e.hidden; }));
      on('unreplace', () => change(() => { delete elOf(sel.sel).replace; }));
      on('reset-el', () => change(() => { delete design.elements[sel.sel]; }));
      on('download', () => {
        const el = find(sel.sel);
        if (!el) throw new Error('It is not on this screen right now');
        const name = `${(el.getAttribute('data-testid') || [...el.classList].filter(stableClass)[0] || el.tagName).toLowerCase().replace(/[^\w-]+/g, '-')}.html`;
        send('download', { name, text: elementPage(el, name) });
      });
    }
    if (sel && sel.type === 'added') {
      const ta = $('text');
      if (ta) ta.oninput = () => { addedOf(sel.id).text = ta.value; styleEl.textContent = toCss(design); window.__ccssRuntime.set(design); send('dirty', { value: dirty() }); $('save').disabled = !dirty(); };
      if (ta) ta.onfocus = () => { undo.push(JSON.stringify(design)); };
      on('delete', () => removeAdded(sel.id));
    }
    on('replace', async () => {
      const f = await pickFile();
      if (!f) return;
      change(() => {
        if (sel.type === 'el') elOf(sel.sel).replace = f;
        else Object.assign(addedOf(sel.id), { kind: f.kind, name: f.name, data: f.data });
      });
      say(`Showing ${f.name} in its place`);
    });
    for (const inp of root.querySelectorAll('[data-num]')) {
      inp.onchange = () => {
        const v = inp.value === '' ? undefined : Number(inp.value);
        change(() => { const t = target(); if (v === undefined || !Number.isFinite(v)) delete t[inp.dataset.num]; else t[inp.dataset.num] = v; });
      };
    }
    for (const b of root.querySelectorAll('[data-reset]')) {
      b.onclick = () => change(() => { const t = target(); for (const k of b.dataset.reset === 'pos' ? ['x', 'y'] : ['width', 'height']) delete t[k]; });
    }
    for (const inp of root.querySelectorAll('[data-color]')) {
      inp.onfocus = () => { inp._before = JSON.stringify(design); };
      inp.oninput = () => { target()[inp.dataset.color] = inp.value; styleEl.textContent = toCss(design); window.__ccssRuntime.set(design); $('save').disabled = !dirty(); };
      inp.onchange = () => { undo.push(inp._before || JSON.stringify(design)); target()[inp.dataset.color] = inp.value; apply(); };
    }
    for (const b of root.querySelectorAll('[data-uncolor]')) b.onclick = () => change(() => { delete target()[b.dataset.uncolor]; });
    on('add-text', () => addItem({ kind: 'text', text: 'Text', width: 160, height: 40 }));
    on('add-file', async () => {
      const f = await pickFile();
      if (f) addItem({ kind: f.kind, name: f.name, data: f.data, width: 200, height: 120 });
    });
    for (const b of root.querySelectorAll('[data-pick]')) b.onclick = () => select(changes[+b.dataset.pick]);
    for (const b of root.querySelectorAll('[data-drop]')) {
      b.onclick = () => { const c = changes[+b.dataset.drop]; if (c.type === 'added') removeAdded(c.id); else change(() => { delete design.elements[c.sel]; }); };
    }
  }

  function addItem(a) {
    const anchor = sel && sel.type === 'el' && find(sel.sel) ? sel.sel : undefined;
    const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    change(() => design.added.push({ id, anchor, x: anchor ? 8 : 120, y: anchor ? 8 : 120, ...a }));
    select({ type: 'added', id });
  }
  function removeAdded(id) {
    change(() => { design.added = design.added.filter(a => a.id !== id); });
    if (sel && sel.type === 'added' && sel.id === id) select(null);
  }

  // ---- outline boxes --------------------------------------------------------------------------------
  function place(box, r) {
    if (!r) { box.style.display = 'none'; return; }
    Object.assign(box.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  }
  function tick() {
    if (!root) return;
    const hr = hoverEl && hoverEl.isConnected && mode === 'select' && !drag ? hoverEl.getBoundingClientRect() : null;
    place($('hover'), hr);
    place($('sel-box'), rectOf(sel));
    frame = requestAnimationFrame(tick);
  }

  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.box { position: fixed; display: none; pointer-events: none; }
#hover { outline: 2px dashed #158fcf; background: rgba(21,143,207,.08); }
#sel-box { outline: 2px solid #f39200; pointer-events: auto; cursor: move; background: rgba(243,146,0,.06); }
.h { position: absolute; width: 10px; height: 10px; background: #fff; border: 2px solid #f39200; border-radius: 2px; }
.h[data-h=nw] { left: -6px; top: -6px; cursor: nwse-resize; } .h[data-h=ne] { right: -6px; top: -6px; cursor: nesw-resize; }
.h[data-h=sw] { left: -6px; bottom: -6px; cursor: nesw-resize; } .h[data-h=se] { right: -6px; bottom: -6px; cursor: nwse-resize; }
.h[data-h=n] { left: calc(50% - 5px); top: -6px; cursor: ns-resize; } .h[data-h=s] { left: calc(50% - 5px); bottom: -6px; cursor: ns-resize; }
.h[data-h=w] { top: calc(50% - 5px); left: -6px; cursor: ew-resize; } .h[data-h=e] { top: calc(50% - 5px); right: -6px; cursor: ew-resize; }
#panel { position: fixed; right: 16px; bottom: 16px; width: 320px; max-height: calc(100vh - 32px); display: flex; flex-direction: column;
  background: #fff; color: #33414d; font: 12px/1.4 'Open Sans', system-ui, sans-serif; border-radius: 8px; box-shadow: 0 6px 28px rgba(0,18,33,.35); overflow: hidden; }
#head { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: #001221; color: #fff; cursor: grab; user-select: none; }
#head b { flex: 1; font-size: 13px; }
#head button { background: transparent; color: #fff; border-color: #3a5066; }
#modes { display: flex; gap: 0; padding: 8px 10px 0; }
#modes button { flex: 1; border-radius: 0; } #modes button:first-child { border-radius: 4px 0 0 4px; } #modes button:last-child { border-radius: 0 4px 4px 0; }
#modes button.on { background: #244c91; border-color: #244c91; color: #fff; }
#body { overflow: auto; padding: 4px 10px; flex: 1; }
#panel.min #body, #panel.min #modes, #panel.min #foot { display: none; }
.sec { padding: 7px 0; border-bottom: 1px solid #e5e6e8; }
.k { font-weight: 600; color: #7f888f; margin-bottom: 4px; }
.row { display: flex; align-items: center; gap: 5px; margin: 3px 0; } .row.wrap { flex-wrap: wrap; }
.row .k { width: 40px; margin: 0; }
.cols { display: flex; flex-wrap: wrap; gap: 8px; }
label.c { display: flex; align-items: center; gap: 4px; color: #7f888f; }
input[type=color] { width: 30px; height: 22px; padding: 0 1px; border: 1px solid #d6dce1; border-radius: 3px; background: #fff; }
input[type=color].unset { opacity: .45; }
input[type=number] { width: 70px; padding: 3px 4px; border: 1px solid #d6dce1; border-radius: 3px; font: inherit; color: inherit; }
label.c input[type=number] { width: 50px; }
textarea { width: 100%; padding: 4px 6px; border: 1px solid #d6dce1; border-radius: 3px; font: 11px/1.35 ui-monospace, monospace; color: inherit; resize: vertical; }
button { font: inherit; padding: 3px 8px; border: 1px solid #d6dce1; border-radius: 4px; background: #fff; color: #33414d; cursor: pointer; }
button:hover:not(:disabled) { border-color: #244c91; color: #244c91; }
button:disabled { opacity: .4; cursor: default; }
button.primary { background: #244c91; border-color: #244c91; color: #fff; } button.primary:hover:not(:disabled) { color: #fff; filter: brightness(1.15); }
button.danger:hover { border-color: #c70816; color: #c70816; }
button.link { flex: 1; border: 0; padding: 1px 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #244c91; background: none; }
ul { list-style: none; margin: 0; padding: 0; } li { display: flex; gap: 4px; align-items: center; }
li button:last-child { padding: 0 6px; }
.hint { color: #7f888f; margin: 2px 0; }
#foot { display: flex; gap: 6px; padding: 8px 10px; border-top: 1px solid #e5e6e8; align-items: center; }
#status { flex: 1; color: #099f24; min-height: 16px; overflow: hidden; text-overflow: ellipsis; } #status.err { color: #c70816; }
`;

  function build() {
    host = document.createElement('div');
    host.id = '__ccss-designer';
    host.setAttribute('style', `all: initial; position: fixed; inset: 0; pointer-events: none; z-index: ${Z};`);
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>
<div id="hover" class="box"></div>
<div id="sel-box" class="box">${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => `<div class="h" data-h="${h}"></div>`).join('')}</div>
<div id="panel" style="pointer-events:auto">
  <div id="head"><b>Visual editor</b><button id="undo" title="Undo (Ctrl+Z)">Undo</button><button id="min" title="Fold the panel">–</button></div>
  <div id="modes"><button id="mode-select" title="Click parts of the app to select them">Select</button><button id="mode-use" title="Clicks go to the app: open another screen, a call…">Use the app</button></div>
  <div id="body"></div>
  <div id="foot"><span id="status"></span><button id="close" title="Leave the visual editor (unsaved changes are dropped)">Close</button><button id="save" class="primary">Save</button></div>
  <input id="file" type="file" accept="image/*,.svg,.html,.htm" hidden>
</div>`;
    document.documentElement.appendChild(host);
    styleEl = document.createElement('style');
    styleEl.id = '__ccss-design-preview';
    document.head.appendChild(styleEl);

    $('sel-box').addEventListener('pointerdown', e => startDrag(e, e.target.dataset.h || 'move'));
    $('undo').onclick = doUndo;
    $('min').onclick = () => $('panel').classList.toggle('min');
    $('mode-select').onclick = () => { mode = 'select'; panel(); };
    $('mode-use').onclick = () => { mode = 'use'; hoverEl = null; panel(); };
    $('save').onclick = () => { send('save', { design }); };
    $('close').onclick = () => { if (!dirty() || confirm('Close the visual editor and discard your unsaved changes?')) send('close'); };
    // The panel can be dragged by its title bar.
    $('head').addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const p = $('panel'), r = p.getBoundingClientRect(), x0 = e.clientX - r.left, y0 = e.clientY - r.top;
      const mv = ev => Object.assign(p.style, { left: `${Math.max(0, Math.min(innerWidth - 80, ev.clientX - x0))}px`, top: `${Math.max(0, Math.min(innerHeight - 40, ev.clientY - y0))}px`, right: 'auto', bottom: 'auto' });
      const up = () => { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); };
      addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true);
    });
  }

  const LISTEN = [['pointermove', onMove], ['pointerdown', onDown], ['pointerup', e => { if (drag) endDrag(e); else block(e); }],
    ['mousedown', block], ['mouseup', block], ['click', block], ['dblclick', block], ['contextmenu', block], ['auxclick', block], ['keydown', onKey]];

  window.__ccssDesigner = {
    start(d, css) {
      if (host) this.stop();
      design = clone(d);
      saved = JSON.stringify(design);
      toCss = css;
      sel = null; mode = 'select'; undo.length = 0;
      build();
      for (const [t, fn] of LISTEN) addEventListener(t, fn, true);
      apply();
      frame = requestAnimationFrame(tick);
      say('Click a part of the app to select it');
    },
    stop() {
      for (const [t, fn] of LISTEN) removeEventListener(t, fn, true);
      cancelAnimationFrame(frame);
      if (host) host.remove();
      if (styleEl) styleEl.remove();
      host = root = styleEl = null; drag = null; hoverEl = null;
    },
    saved() { saved = JSON.stringify(design); panel(); say('Saved'); },
    error(msg) { say(msg, true); },
    note(msg) { say(msg); },
    active: () => !!host,
  };
})();
