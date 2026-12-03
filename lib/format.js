// Pure helpers for the Custom CSS plugin (no Electron imports, so they can be unit-tested).
'use strict';

// Runs inside an app page (stringified and evaluated there): returns the page's own style rules as
// the browser serialises them, each distinct rule once, plus the URLs of external stylesheets.
function collectRules() {
  const seen = new Set(), rules = [], external = [];
  for (const sheet of document.styleSheets) {
    if (sheet.href && !sheet.href.startsWith('file:')) { external.push(sheet.href); continue; }
    let list;
    try { list = sheet.cssRules; } catch (e) { continue; } // not readable from this page
    for (const rule of list) {
      const text = rule.cssText;
      if (!seen.has(text)) { seen.add(text); rules.push(text); }
    }
  }
  return { rules, external };
}

// Reformat browser-serialised CSS (rule.cssText) into indented, one-declaration-per-line text.
// Only braces and semicolons outside strings and parentheses split lines, so data: URLs, quoted
// content and @import URLs stay intact.
function prettyCss(text) {
  const out = [];
  let depth = 0, line = '', quote = '', paren = 0;
  const emit = s => out.push('  '.repeat(depth) + s);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      line += c;
      if (c === '\\') line += text[++i] ?? '';
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c; line += c;
    } else if (c === '(') {
      paren++; line += c;
    } else if (c === ')') {
      if (paren) paren--;
      line += c;
    } else if (paren) {
      line += c;
    } else if (c === '{') {
      emit(`${line.trim()} {`); line = ''; depth++;
    } else if (c === ';') {
      emit(`${line.trim()};`); line = '';
    } else if (c === '}') {
      if (line.trim()) emit(`${line.trim()};`);
      line = '';
      depth = Math.max(0, depth - 1);
      emit('}');
      if (depth === 0) out.push('');
    } else if (/\s/.test(c)) {
      if (line && !line.endsWith(' ')) line += ' ';
    } else {
      line += c;
    }
  }
  if (line.trim()) emit(line.trim());
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.length ? `${out.join('\n')}\n` : '';
}

// The "default CSS" reference document. windows: [{ title, rules: [cssText], external: [url] }]
function defaultCssDocument({ version, windows }) {
  const bar = '='.repeat(76);
  const parts = [`/*
 * Sangoma Phone ${version}: the app's default CSS (for reference)
 *
 * This is what the app already applies by itself, collected from its open windows. Don't paste
 * all of it into Custom CSS. Search it for the part you want to change (the class names, such
 * as .windows-titlebar-container or .form-input, are the app's real ones), then put only your
 * changed rule into Custom CSS. If your rule doesn't win, add !important.
 *
 * Restyle colours, fonts, spacing and borders freely, but leave z-index, position and overflow
 * alone unless you know why the app set them. Example: .selectBox .closeDrawer (z-index 99) is an
 * invisible full-window layer that closes an open dropdown; its list, .selectBox .drawer
 * (z-index 999), has to stay above it or clicking an option only closes the list.
 *
 * Rules the app repeats are listed once. Windows that were not open when this was made (queue
 * summary, meeting) are missing. Stylesheets loaded from the web are referenced, not copied.
 */
`];
  for (const w of windows) {
    parts.push(`/* ${bar}\n   ${w.title} (${w.rules.length} rules)\n   ${bar} */\n`);
    for (const url of w.external) parts.push(`/* also loads the stylesheet ${url.replace(/\*\//g, '*\\/')} */\n`);
    parts.push(prettyCss(w.rules.join('\n')));
  }
  if (!windows.length) parts.push('/* No app window is open, so there is nothing to show. */\n');
  return parts.join('\n');
}

// The template describes the Linux build. On a Mac the menu, the file and the way back to the default
// look are different; each pair is [text in template.css, what it says on a Mac].
const MAC_TEMPLATE_TEXT = [
  [`Edit it in the app with Custom CSS in the navigation bar or
 * ☰ → Plugins → Custom CSS… (it previews live; Save keeps it), or load a .css file there.
 * Everything below is commented out: uncomment what you want. It is stored in
 * ~/.config/Sangoma Phone/custom.css and applied at every start.`,
  `Edit it in the app with Custom CSS in the navigation bar or
 * Sangoma Phone → Plugins → Custom CSS… in the menu bar (it previews live; Save keeps it), or
 * load a .css file there. Everything below is commented out: uncomment what you want. It is
 * stored in ~/Library/Application Support/Sangoma Phone/custom.css and applied at every start.`],
  [`with the tray icon → Plugins → Reset look to
 * default, the editor's Reset to default button, or by running: sangoma-phone --reset-custom-css
 * (also works while the app is running). Your CSS is kept as custom.css.bak.`,
  `with Sangoma Phone → Plugins → Reset look to
 * default in the menu bar (a native menu, so it works whatever the CSS does) or the editor's
 * Reset to default button. Your CSS is kept as custom.css.bak.`],
];
function templateFor(platform, text) {
  if (platform !== 'darwin') return text;
  for (const [linux, mac] of MAC_TEMPLATE_TEXT) {
    if (!text.includes(linux)) throw new Error(`template.css no longer contains: ${linux}`);
    text = text.replace(linux, mac);
  }
  return text;
}

module.exports = { collectRules, prettyCss, defaultCssDocument, templateFor };
