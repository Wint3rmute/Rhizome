// Pure derivation behind the Interfaces page: which ports of a component face
// outwards, who is wired to them, and how the table is filtered and grouped.
//
// Deliberately dependency-free (plain data in, plain data out) so it is
// unit-testable in Node and reusable by the page and its stories. The compiled
// model is projected into the `Iface*` input shapes by `interfacesModel.ts`.

/** Where a declaration sits in the project's sources. */
export interface SourceSpot {
  file: string;
  line: number;
}

/** A port as the table reads it. */
export interface IfacePort {
  label: string;
  fullName: string;
  protocol: string;
  role: "provider" | "consumer" | "peer";
  external: boolean;
  required: boolean;
  tags: string[];
  /** Proxy port: protocol and role come from the delegation target. */
  inferredFrom?: { port: string; owner: string } | undefined;
  /** The port's block in the sources, when the compiler reports one. */
  location?: SourceSpot | undefined;
}

/** A component or instance, addressed by its canonical key. */
export interface IfaceComponent {
  /** Canonical label path (`quadcopter/drone/flight-controller`). */
  key: string;
  label: string;
  fullName: string;
  /** Lucide icon name from the model, empty when it has none. */
  icon: string;
  /** Model colour name, `default` when it has none. */
  color: string;
  /** Top-level definitions have no counterparties: their ports are a contract. */
  isDefinition: boolean;
  ports: IfacePort[];
}

/** A connection, by component key and port label. */
export interface IfaceConnection {
  label: string;
  fromKey: string;
  fromPort: string | undefined;
  toKey: string;
  toPort: string | undefined;
  /** Edge between a component's own port and one of its children's. */
  isDelegation: boolean;
  /** The connection's block in the sources, when the compiler reports one. */
  location?: SourceSpot | undefined;
}

export interface IfaceProtocol {
  label: string;
  fullName: string;
  messages: {
    label: string;
    fullName: string;
    fields: { label: string; type: string; unit: string }[];
  }[];
}

/** A compiler diagnostic (`DiagnosticJS` or a plain fixture). */
export interface CompilerDiagnostic {
  code: string;
  message: string;
  file?: string | null | undefined;
  line?: number | null | undefined;
}

/** The component on the other end of an interface. */
export interface Peer {
  key: string;
  port: string;
  connection: string;
  location: SourceSpot | undefined;
}

export interface RowWarning {
  /** `no-protocol` is this page's own notice: the compiler has no code for it. */
  code: "W008" | "W010" | "no-protocol";
  text: string;
  /** What to change to clear it. */
  hint: string;
  /** The block the warning stems from: the port for W010, the connection for
   * W008. Undefined when the compiler reports none. */
  location: SourceSpot | undefined;
}

/** How an interface is wired right now. */
export type InterfaceStatus =
  /** A definition: the port is a contract, there is nothing to wire to. */
  "contract" | "connected" | "unconnected";

export interface InterfaceRow {
  /** Unique within the table: the port label. */
  id: string;
  port: string;
  fullName: string;
  protocol: string;
  role: IfacePort["role"];
  required: boolean;
  tags: string[];
  inferredFrom: IfacePort["inferredFrom"];
  status: InterfaceStatus;
  peers: Peer[];
  /** Inner component and port the interface is delegated to, if any. */
  delegatedTo: { key: string; port: string } | undefined;
  warnings: RowWarning[];
}

/** An entry of the scope picker. */
export interface ScopeOption {
  key: string;
  label: string;
  isDefinition: boolean;
  /** Ports facing outwards: what the table would list for this scope. */
  interfaceCount: number;
}

/** True when the interface names no protocol. */
export function isUnspecified(row: InterfaceRow): boolean {
  return row.protocol === "" && row.inferredFrom === undefined;
}

/** True when `key` lies strictly inside `scope`. */
export function isInside(scope: string, key: string): boolean {
  return key.startsWith(`${scope}/`);
}

/** Every component as a scope option. Those with outward-facing interfaces
 * come first (they are what the page is for), placed instances before
 * definitions, each group alphabetical by key. */
export function scopeOptions(
  components: readonly IfaceComponent[],
): ScopeOption[] {
  return components
    .map((c) => ({
      key: c.key,
      label: c.label,
      isDefinition: c.isDefinition,
      interfaceCount: c.ports.filter((p) => p.external).length,
    }))
    .sort(
      (a, b) =>
        Number(b.interfaceCount > 0) - Number(a.interfaceCount > 0) ||
        Number(a.isDefinition) - Number(b.isDefinition) ||
        a.key.localeCompare(b.key),
    );
}

/** The scope the page opens on: the first placed component with outward-facing
 * interfaces, else the first definition with some, else the first component. */
export function defaultScope(
  components: readonly IfaceComponent[],
): string | null {
  const options = scopeOptions(components);
  return (
    options.find((o) => !o.isDefinition && o.interfaceCount > 0)?.key ??
    options.find((o) => o.interfaceCount > 0)?.key ??
    options[0]?.key ??
    null
  );
}

/** `key` written relative to the scope's own parent, which is where its
 * connections live: siblings read `esc`, cousins `../battery/power-out`-free
 * shortened paths read `drone/esc`. */
export function relativeKey(scope: string, key: string): string {
  const parent = scope.split("/").slice(0, -1);
  const parts = key.split("/");
  let shared = 0;
  while (
    shared < parent.length &&
    shared < parts.length - 1 &&
    parent[shared] === parts[shared]
  ) {
    shared += 1;
  }
  return parts.slice(shared).join("/");
}

/** The outward-facing interfaces of `scope`: its `external` ports, with the
 * components wired to them (outside the scope) and the inner port they are
 * delegated to (inside it). */
export function interfaceRows(
  scope: IfaceComponent,
  connections: readonly IfaceConnection[],
  diagnostics: readonly CompilerDiagnostic[] = [],
): InterfaceRow[] {
  return scope.ports
    .filter((port) => port.external)
    .map((port) => {
      const peers: Peer[] = [];
      let delegatedTo: InterfaceRow["delegatedTo"];
      for (const conn of connections) {
        const ends = [
          {
            key: conn.fromKey,
            port: conn.fromPort,
            other: [conn.toKey, conn.toPort],
          },
          {
            key: conn.toKey,
            port: conn.toPort,
            other: [conn.fromKey, conn.fromPort],
          },
        ] as const;
        for (const end of ends) {
          if (end.key !== scope.key || end.port !== port.label) continue;
          const [otherKey, otherPort] = end.other;
          if (otherPort === undefined) continue;
          if (isInside(scope.key, otherKey)) {
            delegatedTo = { key: otherKey, port: otherPort };
          } else {
            peers.push({
              key: otherKey,
              port: otherPort,
              connection: conn.label,
              location: conn.location,
            });
          }
        }
      }

      const status: InterfaceStatus = scope.isDefinition
        ? "contract"
        : peers.length > 0
          ? "connected"
          : "unconnected";

      const warnings: RowWarning[] = [];
      if (status === "unconnected" && port.required) {
        warnings.push({
          code: "W010",
          text: "Required port is not wired to anything outside this component.",
          hint: "Connect it to a port in the parent system, or set required = false if it may stay open.",
          location: port.location,
        });
      }
      if (port.protocol === "" && port.inferredFrom === undefined) {
        warnings.push({
          code: "no-protocol",
          text: "No protocol specified: this interface is undocumented.",
          hint: "Set protocol on the port to a top-level protocol block, or define one first.",
          location: port.location,
        });
      }
      // W008 is the compiler's: show its message for the connection to each
      // peer, so this page and the diagnostics bar word it the same.
      for (const peer of peers) {
        const { location } = peer;
        if (location === undefined) continue;
        for (const d of diagnostics) {
          if (
            d.code !== "W008" ||
            d.file !== location.file ||
            d.line !== location.line
          ) {
            continue;
          }
          warnings.push({
            code: "W008",
            text: d.message,
            hint: "Wire it to a port with the same protocol, or change the protocol on one of the two ends.",
            location,
          });
        }
      }

      return {
        id: port.label,
        port: port.label,
        fullName: port.fullName,
        protocol: port.protocol,
        role: port.role,
        required: port.required,
        tags: port.tags,
        inferredFrom: port.inferredFrom,
        status,
        peers,
        delegatedTo,
        warnings,
      };
    });
}

// ── Filter expressions ────────────────────────────────────────────────────

export const FILTER_FIELDS = [
  "tag",
  "protocol",
  "role",
  "peer",
  "text",
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

/** One term of the scope bar's expression, e.g. `tag:radio`. */
export interface Filter {
  field: FilterField;
  value: string;
}

export function formatFilter(filter: Filter): string {
  return filter.field === "text"
    ? `"${filter.value}"`
    : `${filter.field}:${filter.value}`;
}

/** Reads `tag:radio`, `protocol:uart`, `role:provider`, `peer:esc` or bare
 * text. Returns null for empty input or an empty value. */
export function parseFilter(input: string): Filter | null {
  const text = input.trim();
  if (text === "") return null;
  const colon = text.indexOf(":");
  if (colon > 0) {
    const field = text.slice(0, colon).toLowerCase();
    const value = text.slice(colon + 1).trim();
    const known = FILTER_FIELDS.find((f) => f === field && f !== "text");
    if (known !== undefined)
      return value === "" ? null : { field: known, value };
  }
  return { field: "text", value: text.replace(/^"|"$/g, "") };
}

function matches(row: InterfaceRow, filter: Filter): boolean {
  const needle = filter.value.toLowerCase();
  switch (filter.field) {
    case "tag":
      return row.tags.some((t) => t.toLowerCase() === needle);
    case "protocol":
      // `protocol:none` lists the interfaces that name no protocol.
      return needle === "none" && row.protocol === ""
        ? true
        : row.protocol.toLowerCase() === needle;
    case "role":
      return row.role === needle;
    case "peer":
      return row.peers.some((p) => p.key.toLowerCase().includes(needle));
    case "text":
      return (
        row.port.toLowerCase().includes(needle) ||
        row.fullName.toLowerCase().includes(needle)
      );
  }
}

/** Terms on different fields all have to hold; terms on the same field are
 * alternatives (`tag:rf tag:power` is rf or power). */
export function applyFilters(
  rows: readonly InterfaceRow[],
  filters: readonly Filter[],
): InterfaceRow[] {
  return rows.filter((row) =>
    FILTER_FIELDS.every((field) => {
      const terms = filters.filter((f) => f.field === field);
      return terms.length === 0 || terms.some((f) => matches(row, f));
    }),
  );
}

/** Values the bar can offer for each field, taken from the interfaces of the
 * current scope, minus the terms already set. */
export function filterSuggestions(
  rows: readonly InterfaceRow[],
  active: readonly Filter[],
): Filter[] {
  const seen = new Set(active.map(formatFilter));
  const out: Filter[] = [];
  const add = (field: FilterField, values: Iterable<string>) => {
    for (const value of [...new Set(values)].sort()) {
      if (value === "") continue;
      const filter = { field, value };
      if (!seen.has(formatFilter(filter))) out.push(filter);
    }
  };
  add(
    "tag",
    rows.flatMap((r) => r.tags),
  );
  add(
    "protocol",
    rows.map((r) => (r.protocol === "" ? "none" : r.protocol)),
  );
  add(
    "role",
    rows.map((r) => r.role),
  );
  add(
    "peer",
    rows.flatMap((r) => r.peers.map((p) => p.key)),
  );
  return out;
}

// ── Grouping ──────────────────────────────────────────────────────────────

export type GroupBy = "none" | "protocol" | "peer";

export interface RowGroup {
  key: string;
  /** Null for the single ungrouped block. */
  title: string | null;
  rows: InterfaceRow[];
}

/** Splits rows into blocks. Grouping by peer lists an interface under every
 * component it is wired to; unwired ones collect under "Not connected". */
export function groupRows(
  rows: readonly InterfaceRow[],
  by: GroupBy,
): RowGroup[] {
  if (by === "none") return [{ key: "", title: null, rows: [...rows] }];
  const groups = new Map<string, InterfaceRow[]>();
  const push = (title: string, row: InterfaceRow) => {
    groups.set(title, [...(groups.get(title) ?? []), row]);
  };
  for (const row of rows) {
    if (by === "protocol") {
      push(row.protocol === "" ? "No protocol" : row.protocol, row);
    } else if (row.peers.length === 0) {
      push("Not connected", row);
    } else {
      for (const key of new Set(row.peers.map((p) => p.key))) push(key, row);
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, grouped]) => ({ key: title, title, rows: grouped }));
}

// ── URL state ─────────────────────────────────────────────────────────────

/** What the address bar carries, so a view of the table can be linked. */
export interface InterfacesState {
  /** Component keys, one section each, in the order they were added. `null`
   * means the address names none, so the page opens on its default component;
   * `[]` means the person removed every scope on purpose. */
  scopes: string[] | null;
  filters: Filter[];
  group: GroupBy;
}

export function readState(
  params: Pick<URLSearchParams, "get" | "getAll">,
): InterfacesState {
  const group = params.get("group");
  const named = params.getAll("scope");
  return {
    // An empty `scope=` is the written form of "nothing selected".
    scopes:
      named.length === 0 ? null : [...new Set(named.filter((k) => k !== ""))],
    filters: params
      .getAll("f")
      .map(parseFilter)
      .filter((f): f is Filter => f !== null),
    group: group === "protocol" || group === "peer" ? group : "none",
  };
}

export function writeState(state: InterfacesState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.scopes?.length === 0) params.append("scope", "");
  for (const scope of state.scopes ?? []) params.append("scope", scope);
  for (const filter of state.filters) params.append("f", formatFilter(filter));
  if (state.group !== "none") params.set("group", state.group);
  return params;
}

// ── Remembered filters ────────────────────────────────────────────────────

/** Where the page keeps the filter expression between visits. */
export const FILTERS_STORAGE_KEY = "rhizome-interfaces-filters:v1";

export function serializeFilters(filters: readonly Filter[]): string {
  return JSON.stringify(filters.map(formatFilter));
}

/** Reads what `serializeFilters` wrote; anything else (nothing stored, a hand
 * edit, an older format) reads as no filters. */
export function parseStoredFilters(raw: string | null): Filter[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map(parseFilter)
      .filter((f): f is Filter => f !== null);
  } catch {
    return [];
  }
}
