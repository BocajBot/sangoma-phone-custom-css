// node --test tests/*.test.js   — offline checks for lib/format.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const f = require('../lib/format.js');

test('prettyCss: one declaration per line', () => {
  assert.strictEqual(f.prettyCss('.a, .b > c { color: red; margin: 0px 4px; }'),
    '.a, .b > c {\n  color: red;\n  margin: 0px 4px;\n}\n');
  assert.strictEqual(f.prettyCss('.a { color: red }'), '.a {\n  color: red;\n}\n'); // no final semicolon
  assert.strictEqual(f.prettyCss('.empty { }'), '.empty {\n}\n');
  assert.strictEqual(f.prettyCss(''), '');
});

test('prettyCss: semicolons and braces inside strings and url() do not split', () => {
  assert.strictEqual(
    f.prettyCss('.i { background: url(data:image/svg+xml;charset=utf8,%3Csvg%3E) no-repeat; content: "a; } {b"; }'),
    '.i {\n  background: url(data:image/svg+xml;charset=utf8,%3Csvg%3E) no-repeat;\n  content: "a; } {b";\n}\n');
  assert.strictEqual(f.prettyCss(`.q::after { content: "say \\"hi; there\\""; color: blue; }`),
    '.q::after {\n  content: "say \\"hi; there\\"";\n  color: blue;\n}\n');
  assert.strictEqual(
    f.prettyCss('@import url("https://fonts.example/css2?family=Open+Sans:wght@400;700&display=swap");'),
    '@import url("https://fonts.example/css2?family=Open+Sans:wght@400;700&display=swap");\n');
});

test('prettyCss: nested rules as the browser serialises them', () => {
  assert.strictEqual(
    f.prettyCss('@media (max-width: 600px) {\n  .a { color: red; }\n  .b { top: 0px; }\n}\n.c { left: 1px; }'),
    '@media (max-width: 600px) {\n  .a {\n    color: red;\n  }\n  .b {\n    top: 0px;\n  }\n}\n\n.c {\n  left: 1px;\n}\n');
  assert.strictEqual(
    f.prettyCss('@keyframes pulse { \n  0% { transform: scale(1); opacity: 1; }\n  100% { opacity: 0; }\n}'),
    '@keyframes pulse {\n  0% {\n    transform: scale(1);\n    opacity: 1;\n  }\n  100% {\n    opacity: 0;\n  }\n}\n');
});

test('collectRules: each rule once, external and unreadable sheets skipped', () => {
  const sheet = (rules, href = null) => ({ href, cssRules: rules.map(cssText => ({ cssText })) });
  global.document = { styleSheets: [
    sheet(['.a { color: red; }', '.b { top: 0px; }']),
    sheet(['.b { top: 0px; }', '.c { left: 0px; }']),
    sheet(['@font-face { font-family: X; }'], 'https://fonts.example/css?family=X'),
    { href: null, get cssRules() { throw new Error('SecurityError'); } },
    sheet(['.d { right: 0px; }'], 'file:///opt/app/extra.css'),
  ] };
  try {
    assert.deepStrictEqual(f.collectRules(), {
      rules: ['.a { color: red; }', '.b { top: 0px; }', '.c { left: 0px; }', '.d { right: 0px; }'],
      external: ['https://fonts.example/css?family=X'],
    });
    // It is evaluated in the app's pages from its source text, so it must not use anything from this module.
    assert.deepStrictEqual(new Function(`return (${f.collectRules})()`)().external, ['https://fonts.example/css?family=X']);
  } finally { delete global.document; }
});

test('defaultCssDocument: header, one section per window, external sheets referenced', () => {
  const doc = f.defaultCssDocument({ version: '4.2.0', windows: [
    { title: 'Main window', rules: ['.a { color: red; }'], external: ['https://fonts.example/x'] },
    { title: 'Call pane', rules: ['.b { top: 0px; }', '.c { left: 0px; }'], external: [] },
  ] });
  assert.match(doc, /^\/\*\n \* Sangoma Phone 4\.2\.0: the app's default CSS/);
  assert.match(doc, /Main window \(1 rules\)[\s\S]*also loads the stylesheet https:\/\/fonts\.example\/x \*\/[\s\S]*\.a \{\n  color: red;\n\}/);
  assert.match(doc, /Call pane \(2 rules\)[\s\S]*\.b \{\n  top: 0px;\n\}\n\n\.c \{/);
  assert.match(f.defaultCssDocument({ version: '1', windows: [] }), /No app window is open/);
});

test('templateFor: the Mac build gets its own menu, file path and way back to the default look', () => {
  const fs = require('fs'), path = require('path');
  const template = fs.readFileSync(path.join(__dirname, '../template.css'), 'utf8');
  assert.strictEqual(f.templateFor('linux', template), template);
  const mac = f.templateFor('darwin', template);
  assert.match(mac, /~\/Library\/Application Support\/Sangoma Phone\/custom\.css/);
  assert.match(mac, /Sangoma Phone → Plugins → Custom CSS… in the menu bar/);
  assert.match(mac, /Sangoma Phone → Plugins → Reset look to\n \* default in the menu bar/);
  for (const linuxOnly of ['~/.config', '☰', 'tray icon', '--reset-custom-css']) {
    assert.ok(!mac.includes(linuxOnly), `"${linuxOnly}" is left in the Mac template`);
  }
  assert.throws(() => f.templateFor('darwin', 'a template without those lines'), /no longer contains/);
});
