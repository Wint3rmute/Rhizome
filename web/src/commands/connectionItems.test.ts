import { describe, expect, it, vi } from "vitest";
import {
  createPaletteIndex,
  paletteRows,
} from "../components/palette/commandPalette";
import type { Entry } from "../routes/projects/[namespace]/[project]/connections/breakdown";
import { CONNECTIONS_GROUP, connectionItems } from "./connectionItems";

function entry(
  id: number,
  scopePath: string,
  label: string,
  fields: Partial<Entry> = {},
): Entry {
  return {
    id,
    definition: false,
    ref: { scopePath, label },
    line: 1,
    from: `${scopePath}/laptop`,
    to: `${scopePath}/server`,
    from_port: "out",
    to_port: "in",
    full_name: "",
    tags: [],
    level: 0,
    isDelegation: false,
    protocol: undefined,
    realized_by: [],
    complete: true,
    blocking: undefined,
    ...fields,
  };
}

const INDEX = [
  entry(0, "gateway", "uplink", { definition: true }),
  entry(1, "home", "uplink"),
  entry(2, "home", "photos", {
    full_name: "Holiday album sync",
    protocol: "https",
  }),
  entry(3, "home", "backup", { to: "home/photos" }),
];

describe("connectionItems", () => {
  it("lists every connection by name, with definitions last", () => {
    const items = connectionItems(INDEX, vi.fn());
    expect(items.map((item) => item.label)).toEqual([
      "Go to connection backup",
      "Go to connection photos",
      "Go to connection uplink",
      "Go to connection uplink",
    ]);
    expect(items.map((item) => item.id)).toEqual([
      "connection:3",
      "connection:2",
      "connection:1",
      "connection:0",
    ]);
    expect(new Set(items.map((item) => item.group))).toEqual(
      new Set([CONNECTIONS_GROUP]),
    );
  });

  it("shows the ends, and the scope of a name used in several scopes", () => {
    const details = connectionItems(INDEX, vi.fn()).map((item) => item.detail);
    expect(details[1]).toBe("laptop/out → server/in");
    expect(details[2]).toBe("home · laptop/out → server/in");
    expect(details[3]).toBe("gateway · laptop/out → server/in");
  });

  it("opens the chosen connection, scoped when its name is not unique", () => {
    const onOpen = vi.fn();
    const items = connectionItems(INDEX, onOpen);
    items[1]?.action?.();
    items[3]?.action?.();
    expect(onOpen.mock.calls).toEqual([
      [{ scopePath: "home", label: "photos" }, false],
      [{ scopePath: "gateway", label: "uplink" }, true],
    ]);
  });

  it("finds a connection by name, full name or protocol", () => {
    const palette = createPaletteIndex(connectionItems(INDEX, vi.fn()));
    const found = (query: string) =>
      paletteRows(palette, query).map((row) => row.item.id);
    // Not the connection that only ends at a component called photos.
    expect(found("photos")).toEqual(["connection:2"]);
    expect(found("holiday")).toEqual(["connection:2"]);
    expect(found("https")).toEqual(["connection:2"]);
  });

  it("finds a protocol behind a long full name", () => {
    const index = [
      entry(0, "home", "backup", {
        full_name: "Nightly replication between primary and secondary storage",
        protocol: "https",
      }),
      entry(1, "home", "photos", { protocol: "https" }),
    ];
    const palette = createPaletteIndex(connectionItems(index, vi.fn()));
    expect(paletteRows(palette, "https").map((row) => row.item.id)).toEqual([
      "connection:1",
      "connection:0",
    ]);
  });
});
