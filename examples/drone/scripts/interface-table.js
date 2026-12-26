// Generates a table of every connection between two parts, for a spreadsheet
// (interfaces.csv) and for a document (interfaces.md).

const rows = project.connections
  .filter((connection) => !connection.delegation)
  .map(({ path, from, to, protocol }) => ({
    connection: path,
    from: String(from),
    to: String(to),
    protocol: protocol?.fullName ?? "",
  }))
  .sort((a, b) => (a.connection < b.connection ? -1 : 1));

const columns = ["connection", "from", "to", "protocol"];
const table = [columns, ...rows.map((row) => columns.map((key) => row[key]))];

const csvCell = (text) =>
  /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
output.file(
  "interfaces.csv",
  table.map((cells) => cells.map(csvCell).join(",") + "\n").join(""),
);

const markdownRow = (cells) => `| ${cells.join(" | ")} |\n`;
const [header, ...body] = table.map(markdownRow);
output.file(
  "interfaces.md",
  `# Interfaces of ${project.fullName ?? project.name}\n\n` +
    header +
    markdownRow(columns.map(() => "---")) +
    body.join(""),
);

console.log(`${rows.length} interfaces`);
