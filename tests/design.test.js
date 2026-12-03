// node --test tests/   — offline checks for lib/design.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const d = require('../lib/design.js');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('normalizeDesign keeps what it understands and drops the rest', () => {
  const n = d.normalizeDesign({
    elements: {
      '.a > .b:nth-of-type(2)': { x: 10.04, y: 0, width: 200, hidden: true, background: '#ff0000', junk: 1 },
      '.empty': { x: 0, y: 0 },
      '.bad-color': { color: 'red; background: url(x)' },
      '.r': { replace: { kind: 'image', name: 'p.png', data: PNG } },
      '.r2': { replace: { kind: 'image', data: 'data:text/html;base64,AAAA' } },
    },
    added: [
      { id: 'a1', kind: 'text', text: 'Hi', anchor: '.a', x: 5, y: 6 },
      { id: 'a1', kind: 'text', text: 'duplicate id' },
      { id: 'a2', kind: 'image', data: 'javascript:alert(1)' },
      { id: 'a3', kind: 'html', data: '<b>x</b>', anchor: 'x { }' },
      { id: 'bad id', kind: 'text' },
    ],
  });
  assert.deepStrictEqual(n.elements['.a > .b:nth-of-type(2)'], { x: 10, width: 200, hidden: true, background: '#ff0000' });
  assert.ok(!('.empty' in n.elements));
  assert.ok(!('.bad-color' in n.elements));
  assert.strictEqual(n.elements['.r'].replace.data, PNG);
  assert.ok(!('.r2' in n.elements));
  assert.deepStrictEqual(n.added.map(a => a.id), ['a1', 'a3']);
  assert.strictEqual(n.added[0].width, 160);
  assert.strictEqual(n.added[1].anchor, undefined);
});

test('selectors that could break out of their rule are refused', () => {
  for (const s of ['a { color: red }', 'a</style>', 'a; b', '@import "x"', 'a /* x', 'a\nb', '']) assert.strictEqual(d.validSelector(s), false, s);
  for (const s of ['.a > .b', 'div[data-testid="x"]', '#main .row:nth-of-type(3)']) assert.strictEqual(d.validSelector(s), true, s);
});

test('designToCss', () => {
  assert.strictEqual(d.designToCss({ elements: {} }), '');
  const css = d.designToCss(d.normalizeDesign({ elements: {
    '.a': { x: 5, y: -3, height: 40, color: '#00ff00', border: 'transparent' },
    '.h': { hidden: true },
    '.r': { replace: { kind: 'html', data: '<p>x</p>' } },
  } }));
  assert.match(css, /\.a \{\n  translate: 5px -3px !important;\n  height: 40px !important;/);
  assert.match(css, /color: #00ff00 !important;/);
  assert.match(css, /border-color: transparent !important;/);
  assert.match(css, /\.h \{\n  display: none !important;\n\}/);
  assert.match(css, /\.r \{\n  opacity: 0 !important;\n\}/);
  assert.strictEqual((css.match(/flex: none/g) || []).length, 1, 'no repeated declarations');
  // It is also sent into the app's page as source: it must not use anything from outside.
  const again = new Function(`return (${d.designToCss})`)();
  assert.strictEqual(again(d.normalizeDesign({ elements: { '.h': { hidden: true } } })), d.designToCss(d.normalizeDesign({ elements: { '.h': { hidden: true } } })));
});

test('checkSize and countChanges', () => {
  const n = d.normalizeDesign({ elements: { '.a': { hidden: true } }, added: [{ id: 'x', kind: 'text' }] });
  assert.strictEqual(d.countChanges(n), 2);
  assert.doesNotThrow(() => d.checkSize(n));
  assert.throws(() => d.checkSize({ big: 'x'.repeat(25 * 1024 * 1024) }), /too large/);
});
