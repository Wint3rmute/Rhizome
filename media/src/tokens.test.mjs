import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderTokensCss, renderTokensTable } from './tokens.mjs';

const tokens = {
  themes: ['light', 'dark'],
  colors: {
    bg: { light: '#f7f7f7', dark: '#0a0a0a' },
    'line-strong': { light: '#8f8f8f', dark: '#5c5c5c' },
  },
};

test('the web app gets a block of variables for each theme', () => {
  const css = renderTokensCss(tokens);
  assert.match(css, /^\/\* .*just assets.*\*\/\n/s);
  assert.equal(
    css.slice(css.indexOf('*/') + 4),
    `[data-theme="light"] {
  --bg: #f7f7f7;
  --line-strong: #8f8f8f;
}

:where(:root),
[data-theme="dark"] {
  --bg: #0a0a0a;
  --line-strong: #5c5c5c;
}
`,
  );
});

test('the renderer gets a line for each colour', () => {
  assert.equal(
    renderTokensTable(tokens),
    'theme light dark\nbg #f7f7f7 #0a0a0a\nline-strong #8f8f8f #5c5c5c\n',
  );
});

test('a colour that is wrong or missing in a theme is an error', () => {
  const cases = [
    [{ light: '#f7f7f7' }, /`bg` has no value in dark/],
    [{ light: '#f7f7f7', dark: '#0a0a0a', sepia: '#704214' }, /`bg` has a value in sepia, which is no theme/],
    [{ light: '#f7f7f7', dark: '#fff' }, /`bg` is "#fff" in dark/],
    [{ light: '#f7f7f7', dark: '#0A0A0A' }, /`bg` is "#0A0A0A" in dark/],
    [{ light: '#f7f7f7', dark: '#0a0a0a; --ink: red' }, /`bg` is "#0a0a0a; --ink: red" in dark/],
    [{ light: '#f7f7f7', dark: null }, /`bg` is null in dark/],
  ];
  for (const [bg, message] of cases) {
    const wrong = { ...tokens, colors: { ...tokens.colors, bg } };
    assert.throws(() => renderTokensCss(wrong), message);
    assert.throws(() => renderTokensTable(wrong), message);
  }
});

test('a name that is no CSS variable is an error', () => {
  const wrong = { ...tokens, colors: { 'line strong': tokens.colors.bg } };
  assert.throws(() => renderTokensCss(wrong), /`line strong` is no name for a token/);
});
