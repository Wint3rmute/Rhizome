import { describe, expect, it } from "vitest";
import {
  applyFilters,
  defaultScope,
  filterSuggestions,
  groupRows,
  interfaceRows,
  isUnspecified,
  parseFilter,
  parseStoredFilters,
  readState,
  relativeKey,
  scopeOptions,
  serializeFilters,
  writeState,
  type IfaceComponent,
  type IfaceConnection,
  type IfacePort,
} from "./interfaces";

function port(label: string, over: Partial<IfacePort> = {}): IfacePort {
  return {
    label,
    fullName: "",
    protocol: "uart",
    role: "peer",
    external: true,
    required: true,
    tags: [],
    ...over,
  };
}

function component(
  key: string,
  ports: IfacePort[],
  isDefinition = false,
): IfaceComponent {
  return {
    key,
    label: key.split("/").pop() ?? key,
    fullName: "",
    icon: "",
    color: "default",
    isDefinition,
    ports,
  };
}

function wire(
  label: string,
  from: [string, string],
  to: [string, string],
  over: Partial<IfaceConnection> = {},
): IfaceConnection {
  return {
    label,
    fromKey: from[0],
    fromPort: from[1],
    toKey: to[0],
    toPort: to[1],
    isDelegation: false,
    ...over,
  };
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("fixture missing");
  return value;
}

const FC = "quad/drone/fc";
const components = [
  component(FC, [
    port("gps", { tags: ["data", "navigation"] }),
    port("rc-in", { protocol: "crsf", role: "consumer", tags: ["rf"] }),
    port("debug", { external: false }),
    port("spare", { required: false }),
  ]),
  component("quad/drone/gps", [port("serial", { external: false })]),
  component("quad/drone/rx", [
    port("crsf", { protocol: "crsf", role: "provider", external: false }),
  ]),
  component("fc", [port("gps")], true),
];
const connections = [
  wire("gps-link", [FC, "gps"], ["quad/drone/gps", "serial"]),
  wire("rc-link", ["quad/drone/rx", "crsf"], [FC, "rc-in"]),
];

describe("interfaceRows", () => {
  const scope = must(components[0]);
  const rows = interfaceRows(scope, connections);

  it("lists only external ports", () => {
    expect(rows.map((r) => r.port)).toEqual(["gps", "rc-in", "spare"]);
  });

  it("resolves the component on the other end whichever way the wire points", () => {
    expect(rows[0]?.peers).toEqual([
      { key: "quad/drone/gps", port: "serial", connection: "gps-link" },
    ]);
    expect(rows[1]?.peers[0]?.key).toBe("quad/drone/rx");
  });

  it("flags a required port that nothing is wired to as W010", () => {
    expect(rows[0]?.status).toBe("connected");
    const unwired = interfaceRows(scope, connections.slice(1));
    expect(unwired[0]?.status).toBe("unconnected");
    expect(unwired[0]?.warnings.map((w) => w.code)).toEqual(["W010"]);
  });

  it("points a warning at the block it stems from", () => {
    const placed = component(FC, [
      port("gps", { location: { file: "main.hcl", line: 12 } }),
    ]);
    const [unwired] = interfaceRows(placed, []);
    expect(unwired?.warnings[0]?.location).toEqual({
      file: "main.hcl",
      line: 12,
    });

    const wired = wire("gps-link", [FC, "gps"], ["quad/drone/gps", "serial"], {
      location: { file: "main.hcl", line: 40 },
    });
    const [mismatch] = interfaceRows(
      placed,
      [wired],
      [{ code: "W008", message: "mismatch", file: "main.hcl", line: 40 }],
    );
    expect(mismatch?.warnings[0]?.location).toEqual({
      file: "main.hcl",
      line: 40,
    });
  });

  it("warns once, as no-protocol, about a port that names no protocol", () => {
    const bare = component(FC, [port("io", { protocol: "", required: false })]);
    const [row] = interfaceRows(bare, []);
    expect(row?.warnings.map((w) => w.code)).toEqual(["no-protocol"]);
    expect(row === undefined ? false : isUnspecified(row)).toBe(true);
  });

  it("does not call a proxy port unspecified: it inherits its protocol", () => {
    const proxy = component(FC, [
      port("bus", {
        protocol: "",
        required: false,
        inferredFrom: { port: "uart", owner: "mcu" },
      }),
    ]);
    const [row] = interfaceRows(proxy, []);
    expect(row?.warnings).toEqual([]);
  });

  it("does not warn for an optional unwired port", () => {
    expect(rows[2]?.status).toBe("unconnected");
    expect(rows[2]?.warnings).toEqual([]);
  });

  it("treats a delegation edge as the inside of the interface, not a peer", () => {
    const outer = component("sys/box", [port("bus")]);
    const delegation = wire("d", ["sys/box", "bus"], ["sys/box/mcu", "uart"], {
      isDelegation: true,
    });
    const [row] = interfaceRows(outer, [delegation]);
    expect(row?.peers).toEqual([]);
    expect(row?.delegatedTo).toEqual({ key: "sys/box/mcu", port: "uart" });
  });

  it("shows the compiler's W008 for a peer's connection, word for word", () => {
    const link = wire("gps-link", [FC, "gps"], ["quad/drone/gps", "serial"], {
      location: { file: "main.hcl", line: 12 },
    });
    const message =
      "connection `gps-link`: `fc/gps` uses protocol `uart`, but `gps/serial` uses protocol `spi`";
    const [row] = interfaceRows(
      scope,
      [link],
      [
        { code: "W008", message, file: "main.hcl", line: 12 },
        // Another connection's W008 stays off this row.
        { code: "W008", message: "elsewhere", file: "main.hcl", line: 40 },
      ],
    );
    expect(row?.warnings).toEqual([
      {
        code: "W008",
        text: message,
        hint: "Wire it to a port with the same protocol, or change the protocol on one of the two ends.",
        location: { file: "main.hcl", line: 12 },
      },
    ]);
  });

  it("shows a definition's ports as a contract with no warnings", () => {
    const def = must(components[3]);
    const [row] = interfaceRows(def, connections);
    expect(row?.status).toBe("contract");
    expect(row?.warnings).toEqual([]);
  });
});

describe("scope", () => {
  it("lists components with interfaces first, instances before definitions", () => {
    const options = scopeOptions(components);
    expect(options.map((o) => o.key)).toEqual([
      FC,
      "fc",
      "quad/drone/gps",
      "quad/drone/rx",
    ]);
    expect(options[0]?.interfaceCount).toBe(3);
  });

  it("opens on the first placed component that has interfaces", () => {
    expect(defaultScope(components)).toBe(FC);
    expect(defaultScope([])).toBeNull();
  });

  it("writes peers relative to the scope's parent", () => {
    expect(relativeKey(FC, "quad/drone/gps")).toBe("gps");
    expect(relativeKey(FC, "quad/ground/pc")).toBe("ground/pc");
  });
});

describe("filters", () => {
  const rows = interfaceRows(must(components[0]), connections);

  it("parses field expressions and bare text", () => {
    expect(parseFilter("tag:rf")).toEqual({ field: "tag", value: "rf" });
    expect(parseFilter("gps")).toEqual({ field: "text", value: "gps" });
    expect(parseFilter("tag:")).toBeNull();
    expect(parseFilter("  ")).toBeNull();
  });

  it("lists the interfaces without a protocol under protocol:none", () => {
    const bare = component(FC, [port("io", { protocol: "" }), port("gps")]);
    const all = interfaceRows(bare, []);
    const none = applyFilters(all, [{ field: "protocol", value: "none" }]);
    expect(none.map((r) => r.port)).toEqual(["io"]);
    expect(
      filterSuggestions(all, []).some(
        (f) => f.field === "protocol" && f.value === "none",
      ),
    ).toBe(true);
  });

  it("narrows by tag", () => {
    const out = applyFilters(rows, [{ field: "tag", value: "rf" }]);
    expect(out.map((r) => r.port)).toEqual(["rc-in"]);
  });

  it("ors terms on one field and ands across fields", () => {
    const either = applyFilters(rows, [
      { field: "tag", value: "rf" },
      { field: "tag", value: "data" },
    ]);
    expect(either.map((r) => r.port)).toEqual(["gps", "rc-in"]);
    const both = applyFilters(rows, [
      { field: "tag", value: "rf" },
      { field: "protocol", value: "uart" },
    ]);
    expect(both).toEqual([]);
  });

  it("offers values from the current rows, minus those already set", () => {
    const tags = filterSuggestions(rows, [{ field: "tag", value: "rf" }])
      .filter((f) => f.field === "tag")
      .map((f) => f.value);
    expect(tags).toEqual(["data", "navigation"]);
  });
});

describe("groupRows", () => {
  const rows = interfaceRows(must(components[0]), connections);

  it("returns one untitled block when ungrouped", () => {
    expect(groupRows(rows, "none")).toHaveLength(1);
  });

  it("groups by protocol", () => {
    const groups = groupRows(rows, "protocol");
    expect(groups.map((g) => g.title)).toEqual(["crsf", "uart"]);
    expect(groups[1]?.rows.map((r) => r.port)).toEqual(["gps", "spare"]);
  });

  it("groups by peer and collects unwired interfaces", () => {
    const titles = groupRows(rows, "peer").map((g) => g.title);
    expect(titles).toEqual([
      "Not connected",
      "quad/drone/gps",
      "quad/drone/rx",
    ]);
  });
});

describe("remembered filters", () => {
  it("round-trips a filter expression", () => {
    const filters = [
      { field: "tag" as const, value: "rf" },
      { field: "text" as const, value: "gps link" },
    ];
    expect(parseStoredFilters(serializeFilters(filters))).toEqual(filters);
  });

  it("reads missing or damaged storage as no filters", () => {
    expect(parseStoredFilters(null)).toEqual([]);
    expect(parseStoredFilters("not json")).toEqual([]);
    expect(parseStoredFilters('{"a":1}')).toEqual([]);
    expect(parseStoredFilters('["tag:rf", 7, "tag:"]')).toEqual([
      { field: "tag", value: "rf" },
    ]);
  });
});

describe("URL state", () => {
  it("round-trips scopes, filters and grouping", () => {
    const state = {
      scopes: [FC, "quad/drone/gps"],
      filters: [
        { field: "tag" as const, value: "rf" },
        { field: "text" as const, value: "gps link" },
      ],
      group: "protocol" as const,
    };
    expect(readState(writeState(state))).toEqual(state);
  });

  it("keeps a cleared scope apart from an unspecified one", () => {
    const cleared = { scopes: [], filters: [], group: "none" as const };
    expect(writeState(cleared).toString()).toBe("scope=");
    expect(readState(writeState(cleared)).scopes).toEqual([]);
  });

  it("defaults to no scope given, no filters, no grouping", () => {
    expect(readState(new URLSearchParams(""))).toEqual({
      scopes: null,
      filters: [],
      group: "none",
    });
  });
});
