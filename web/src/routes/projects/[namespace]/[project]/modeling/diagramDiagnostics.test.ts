import { expect, it } from "vitest";
import { diagramDiagnostics } from "./diagramDiagnostics";

it("keeps a shared port declaration local to the exact instance and port", () => {
  const port = { code: "W014", message: "bad protocol", target: { port: 0 } };
  const unused = { code: "W010", message: "unused", target: { port: 1 } };
  const connection = {
    code: "W008",
    message: "protocol mismatch",
    target: { connection: 1 },
  };
  const orphan = { code: "W003", message: "orphan", target: { component: 2 } };
  const docs = {
    code: "W018",
    message: "missing documentation",
    target: { component: 0 },
  };
  const rows = diagramDiagnostics(
    [
      port,
      unused,
      connection,
      orphan,
      docs,
      { code: "W012", message: "global" },
    ],
    [
      { label: "sensor" },
      { label: "left", source: "sensor" },
      { label: "right", source: "sensor" },
    ],
    [
      { owner_component_index: 1, label: "p" },
      { owner_component_index: 2, label: "p" },
    ],
    [
      { from: 1, from_port: "p", to: 3, to_port: "q" },
      { from: 3, from_port: "q", to: 1, to_port: "other" },
      { from: 3, from_port: "q", to: 1, to_port: "p" },
      // The outside of this proxy is unused, despite its inner delegation.
      { from: 2, from_port: "p", to: 3, to_port: "p" },
    ],
  );
  expect(rows.nodes.get(1)).toEqual([port, connection, docs]);
  expect(rows.nodes.get(2)).toEqual([unused, orphan, docs]);
  expect(rows.edges.get(0)).toEqual([port]);
  expect(rows.edges.get(1)).toEqual([connection]);
  expect(rows.edges.get(2)).toEqual([port]);
  expect(rows.edges.has(3)).toBe(false);
  expect(rows.nodes.get(3)).toEqual([connection]);
});
