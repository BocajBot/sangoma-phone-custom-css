// The visual editor's changes ("design"): what they look like, how they are checked, and the CSS they
// make. Pure (no Electron), so it can be unit-tested; designToCss also runs inside the app's page.
//
// design = {
//   version: 1,
//   elements: { '<CSS selector>': { x, y, width, height, hidden, background, color, border,
//                                   replace: { kind: 'image' | 'html', name, data } } },
//   added: [ { id, kind: 'text' | 'image' | 'html', name, data, text, anchor, x, y, width, height,
//              background, color, fontSize } ],
// }
// Elements: x/y move them (CSS translate, so the app's layout is left as it is), width/height size
// them, hidden removes them, colours restyle them, replace shows a picture or HTML in their place
// (the element stays, invisible, so clicking there still works).
// Added: drawn over the app's page at x/y from the top-left corner of the anchor element (shown only
// while that element is), or of the window when there is no anchor. image data is a data: URL, html
// data is an HTML document (shown sandboxed: no scripts).
'use strict';

const MAX_ITEM = 4 * 1024 * 1024;    // one picture or HTML file (as a data: URL or text)
const MAX_DESIGN = 24 * 1024 * 1024; // the whole design, as JSON
const COLOR = /^(#[0-9a-f]{3,8}|transparent)$/i;
const KINDS = ['text', 'image', 'html'];

const num = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v)) * 10) / 10 : undefined);
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : undefined);
const color = v => (typeof v === 'string' && COLOR.test(v) ? v : undefined);
// A selector goes into a stylesheet as it is: nothing that could end its rule or the sheet.
const validSelector = s => typeof s === 'string' && s.trim().length > 0 && s.length <= 600 && !/[{}<\\\n\r@;]|\/\*|\*\//.test(s);
const validData = (kind, d) => typeof d === 'string' && d.length <= MAX_ITEM &&
  (kind === 'image' ? /^data:image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif);base64,[A-Za-z0-9+/=]+$/.test(d) : true);
const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false));

function cleanReplace(r) {
  if (!r || typeof r !== 'object' || !['image', 'html'].includes(r.kind) || !validData(r.kind, r.data)) return undefined;
  return { kind: r.kind, name: str(r.name, 200) || '', data: r.data };
}

// A design as received (from a file, or from the app's page): only what is understood, checked.
function normalizeDesign(input) {
  const d = input && typeof input === 'object' ? input : {};
  const elements = {};
  for (const [sel, e] of Object.entries(d.elements && typeof d.elements === 'object' ? d.elements : {})) {
    if (!validSelector(sel) || !e || typeof e !== 'object') continue;
    const out = clean({
      x: num(e.x, -10000, 10000), y: num(e.y, -10000, 10000),
      width: num(e.width, 1, 10000), height: num(e.height, 1, 10000),
      hidden: e.hidden === true,
      background: color(e.background), color: color(e.color), border: color(e.border),
      replace: cleanReplace(e.replace),
    });
    if (out.x === 0) delete out.x;
    if (out.y === 0) delete out.y;
    if (Object.keys(out).length) elements[sel.trim()] = out;
  }
  const added = [];
  const ids = new Set();
  for (const a of Array.isArray(d.added) ? d.added : []) {
    if (!a || typeof a !== 'object' || !KINDS.includes(a.kind)) continue;
    const id = str(a.id, 60);
    if (!id || !/^[\w-]+$/.test(id) || ids.has(id)) continue;
    if (a.kind !== 'text' && !validData(a.kind, a.data)) continue;
    ids.add(id);
    added.push(clean({
      id, kind: a.kind, name: str(a.name, 200),
      data: a.kind === 'text' ? undefined : a.data,
      text: a.kind === 'text' ? str(a.text, 5000) || '' : undefined,
      anchor: validSelector(a.anchor) ? a.anchor.trim() : undefined,
      x: num(a.x, -10000, 10000) ?? 0, y: num(a.y, -10000, 10000) ?? 0,
      width: num(a.width, 4, 10000) ?? 160, height: num(a.height, 4, 10000) ?? 60,
      background: color(a.background), color: color(a.color), fontSize: num(a.fontSize, 6, 200),
    }));
  }
  return { version: 1, elements, added };
}

function checkSize(design) {
  if (JSON.stringify(design).length > MAX_DESIGN) throw new Error('The visual changes are too large (pictures and files over 24 MB in all).');
}

const countChanges = d => Object.keys(d.elements).length + d.added.length;

// The CSS for a design's element changes. Self-contained (no outside names): it is also sent into the
// app's page as source text, for the live preview while editing.
function designToCss(design) {
  const out = [];
  for (const [sel, e] of Object.entries((design && design.elements) || {})) {
    const p = [];
    if (e.hidden) p.push('display: none');
    if (e.x || e.y) p.push(`translate: ${e.x || 0}px ${e.y || 0}px`);
    if (e.width) p.push(`width: ${e.width}px`, `min-width: ${e.width}px`, `max-width: ${e.width}px`, 'flex: none', 'box-sizing: border-box');
    if (e.height) p.push(`height: ${e.height}px`, `min-height: ${e.height}px`, `max-height: ${e.height}px`, 'flex: none', 'box-sizing: border-box');
    if (e.background) p.push(`background-color: ${e.background}`, 'background-image: none');
    if (e.color) p.push(`color: ${e.color}`);
    if (e.border) p.push(`border-color: ${e.border}`);
    if (e.replace) p.push('opacity: 0');
    if (!p.length) continue;
    out.push(`${sel} {\n${[...new Set(p)].map(x => `  ${x} !important;`).join('\n')}\n}`);
  }
  return out.length ? `/* Visual editor */\n${out.join('\n')}\n` : '';
}

module.exports = { normalizeDesign, designToCss, checkSize, countChanges, validSelector, MAX_ITEM };
