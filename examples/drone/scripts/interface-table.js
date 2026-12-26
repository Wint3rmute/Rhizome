// Generates a table of every connection between two parts, for a spreadsheet
// (interfaces.csv) and for a document (interfaces.md).

import { csv, markdown } from "./lib/table.js";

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

output.file("interfaces.csv", csv(table));
output.file(
  "interfaces.md",
  `# Interfaces of ${project.fullName ?? project.name}\n\n` + markdown(table),
);

console.log(`${rows.length} interfaces`);
