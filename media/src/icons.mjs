// icons.mjs — Lucide's icons as the table that the Rust renderer is built from.

const LINE = /^[a-z0-9-]+ (<[a-z]+( [a-z0-9-]+="[^"<>&\n]*")+\/>)+$/;

/**
 * A line for each icon, sorted by name: the name and the SVG elements.
 * @param {Record<string, [tag: string, attributes: Record<string, string>][]>} icons
 *   Lucide's `icon-nodes.json`
 */
export function renderIconsTable(icons) {
  const lines = Object.keys(icons).sort().map((name) => {
    const elements = icons[name].map(([tag, attributes]) => {
      const list = Object.entries(attributes).map(([key, value]) => ` ${key}="${value}"`);
      return `<${tag}${list.join('')}/>`;
    });
    const line = `${name} ${elements.join('')}`;
    if (!LINE.test(line)) throw new Error(`the icon \`${name}\` does not fit in the table: ${line}`);
    return `${line}\n`;
  });
  return lines.join('');
}
