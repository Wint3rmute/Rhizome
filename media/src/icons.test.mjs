import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderIconsTable } from './icons.mjs';

test('an icon is its name and its SVG elements, and they are sorted by name', () => {
  const icons = {
    'link-2': [['line', { x1: '8', x2: '16', y1: '12', y2: '12' }], ['path', { d: 'M9 17H7' }]],
    link: [['path', { d: 'M10 13' }]],
  };
  assert.equal(
    renderIconsTable(icons),
    'link <path d="M10 13"/>\nlink-2 <line x1="8" x2="16" y1="12" y2="12"/><path d="M9 17H7"/>\n',
  );
});

test('an icon that does not fit in the table is an error', () => {
  const shape = [['path', { d: 'M9 17H7' }]];
  const cases = {
    'two words': shape,
    empty: [],
    text: [['path', { d: 'M9"/><script' }]],
    lines: [['path', { d: 'M9\n17' }]],
  };
  for (const [name, nodes] of Object.entries(cases)) {
    assert.throws(() => renderIconsTable({ link: shape, [name]: nodes }), new RegExp(`the icon \`${name}\``));
  }
});
