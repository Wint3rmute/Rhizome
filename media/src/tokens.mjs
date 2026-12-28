// tokens.mjs — the theme colours of design/tokens.json, as the CSS variables of
// the web app and as the table that the Rust renderer is built from.

/** The theme of a page without `data-theme`, as for daisyUI in web/src/app.css. */
const DEFAULT_THEME = 'dark';

/**
 * @typedef {object} Tokens
 * @property {string[]} themes
 * @property {Record<string, Record<string, string>>} colors the value in each theme, by name
 */

/** @param {Tokens} tokens */
function check({ themes, colors }) {
  for (const [name, values] of Object.entries(colors)) {
    const fail = (problem) => {
      throw new Error(`design/tokens.json: \`${name}\` ${problem}`);
    };
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) fail('is no name for a token');
    for (const theme of themes) {
      if (!(theme in values)) fail(`has no value in ${theme}`);
      const value = values[theme];
      if (!/^#[0-9a-f]{6}$/.test(value)) fail(`is ${JSON.stringify(value)} in ${theme}, not a colour like "#0a5cff"`);
    }
    const other = Object.keys(values).find((theme) => !themes.includes(theme));
    if (other) fail(`has a value in ${other}, which is no theme`);
  }
}

/**
 * A block of variables for each theme.
 * @param {Tokens} tokens
 */
export function renderTokensCss(tokens) {
  check(tokens);
  const blocks = tokens.themes.map((theme) => {
    const variables = Object.entries(tokens.colors).map(([name, values]) => `  --${name}: ${values[theme]};\n`);
    // `:where` has no specificity, so a page with another theme gets that one.
    const fallback = theme === DEFAULT_THEME ? ':where(:root),\n' : '';
    return `\n${fallback}[data-theme="${theme}"] {\n${variables.join('')}}\n`;
  });
  return `/* The theme colours of design/tokens.json. Written by \`just assets\`. */\n${blocks.join('')}`;
}

/**
 * A line for each colour, with its value in every theme.
 * @param {Tokens} tokens
 */
export function renderTokensTable(tokens) {
  check(tokens);
  const { themes, colors } = tokens;
  const rows = Object.entries(colors).map(([name, values]) => [name, ...themes.map((theme) => values[theme])]);
  return [['theme', ...themes], ...rows].map((row) => `${row.join(' ')}\n`).join('');
}
