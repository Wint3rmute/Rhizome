// Writes a table as text. A table is a list of rows, each a list of cells;
// the first row is the header.

/** @param {string[][]} rows */
export function csv(rows) {
  const cell = (text) =>
    /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  return rows.map((row) => row.map(cell).join(",") + "\n").join("");
}

/** @param {string[][]} rows */
export function markdown([header, ...body]) {
  const line = (row) => `| ${row.join(" | ")} |\n`;
  return [header, header.map(() => "---"), ...body].map(line).join("");
}
