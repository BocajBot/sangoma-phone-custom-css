// Runs inside the app's main page (sent by main.js): draws the visual editor's added elements and
// replacements in a layer over the page. The layer lets every click through to the app, sits outside
// the app's own DOM (React's), and follows the elements it belongs to as they move or disappear.
//   window.__ccssRuntime.set(design)  show these (the same design again changes nothing)
//   window.__ccssRuntime.items()      the added elements on screen: [{ id, rect }] (for the editor)
//   window.__ccssRuntime.remove()     take the layer away
(() => {
  if (window.__ccssRuntime) return;
  const host = document.createElement('div');
  host.id = '__ccss-layer';
  host.setAttribute('style', 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147482000; contain: strict;');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>.i { position: fixed; box-sizing: border-box; overflow: hidden; pointer-events: none; display: none; }'
    + ' .i img { width: 100%; height: 100%; object-fit: contain; display: block; }'
    + ' .i iframe { width: 100%; height: 100%; border: 0; display: block; background: transparent; }'
    + ' .t { white-space: pre-wrap; font: 14px/1.35 "Open Sans", sans-serif; padding: 4px 6px; }</style>';
  const items = new Map(); // key -> { node, spec, kind: 'replace' | 'added', el, checked }
  let frame = 0;

  const attach = () => { if (!host.isConnected) document.documentElement.appendChild(host); };
  const content = (kind, data, text) => {
    if (kind === 'image') { const img = document.createElement('img'); img.src = data; img.alt = ''; return img; }
    if (kind === 'html') {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', '');   // no scripts, no forms, no navigation: it can only be looked at
      f.setAttribute('tabindex', '-1');
      f.srcdoc = data;
      return f;
    }
    const t = document.createElement('div'); t.className = 't'; t.textContent = text || ''; return t;
  };
  function build(key, kind, spec) {
    const node = document.createElement('div');
    node.className = 'i';
    node.dataset.key = key;
    node.appendChild(spec.kind === 'text' ? content('text', null, spec.text) : content(spec.kind, spec.data));
    if (spec.kind === 'text') {
      node.style.color = spec.color || '#33414d';
      if (spec.fontSize) node.firstChild.style.fontSize = `${spec.fontSize}px`;
    }
    if (kind === 'added' && spec.background) node.style.background = spec.background;
    root.appendChild(node);
    return { node, spec, kind, el: null, checked: 0 };
  }

  // The element an entry belongs to, looked up again now and then (the app re-renders its page).
  function element(it, now, sel) {
    if (!sel) return null;
    if (it.el && it.el.isConnected && now - it.checked < 500) return it.el;
    it.checked = now;
    try { it.el = document.querySelector(sel); } catch { it.el = null; }
    return it.el;
  }
  const shown = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 1 && r.height < 1) return null;
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: false })) return null;
    return r;
  };

  function tick() {
    frame = 0;
    if (!items.size) return;
    attach();
    const now = performance.now();
    for (const [key, it] of items) {
      const s = it.node.style;
      if (it.kind === 'replace') {
        const el = element(it, now, key.slice(2));
        const r = shown(el);
        // Something of the app's on top of it (a dialog, a menu): the replacement steps back too.
        let covered = false;
        if (r) {
          const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
          const hit = document.elementFromPoint(cx, cy);
          covered = !!hit && hit !== el && !el.contains(hit) && hit !== host;
        }
        if (!r || covered) { s.display = 'none'; continue; }
        Object.assign(s, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      } else {
        const sp = it.spec;
        let base = { left: 0, top: 0 };
        if (sp.anchor) {
          base = shown(element(it, now, sp.anchor));
          if (!base) { s.display = 'none'; continue; }
        }
        Object.assign(s, { display: 'block', left: `${base.left + sp.x}px`, top: `${base.top + sp.y}px`, width: `${sp.width}px`, height: `${sp.height}px` });
      }
    }
    frame = requestAnimationFrame(tick);
  }

  let last = '';
  function set(design) {
    const want = new Map();
    for (const [sel, e] of Object.entries((design && design.elements) || {})) if (e.replace) want.set(`r:${sel}`, ['replace', e.replace]);
    for (const a of (design && design.added) || []) want.set(`a:${a.id}`, ['added', a]);
    const sig = JSON.stringify([...want]);
    if (sig === last) return;
    last = sig;
    for (const [key, it] of items) {
      if (JSON.stringify([it.kind, it.spec]) !== JSON.stringify(want.get(key) || null)) { it.node.remove(); items.delete(key); }
    }
    for (const [key, [kind, spec]] of want) if (!items.has(key)) items.set(key, build(key, kind, spec));
    if (items.size) { attach(); if (!frame) frame = requestAnimationFrame(tick); } else host.remove();
  }

  window.__ccssRuntime = {
    set,
    items: () => [...items].filter(([k, it]) => k.startsWith('a:') && it.node.style.display === 'block')
      .map(([k, it]) => ({ id: k.slice(2), rect: it.node.getBoundingClientRect() })),
    remove() { for (const it of items.values()) it.node.remove(); items.clear(); last = ''; host.remove(); cancelAnimationFrame(frame); frame = 0; },
  };
})();
