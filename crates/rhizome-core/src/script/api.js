// The API a project script sees, documented in `api.d.ts`.
//
// Evaluates to a function that Rust calls once per run, before the script. It
// links the model `data` (see `model_data.rs`) into read-only objects and
// leaves `project`, `report`, `output` and `console` as globals. `host` holds
// the Rust functions that record what the script does.
(function (data, host) {
  "use strict";

  // What a script says crosses into Rust as UTF-8.
  const text = (value) => String(value).toWellFormed();

  // ── The model ──────────────────────────────────────────────────────────────

  /** Anything declared in the model. Prints as its path. */
  class Element {
    toString() {
      return this.path;
    }
    // Other elements are written as their paths: the model has cycles.
    toJSON() {
      return Object.fromEntries(
        Object.entries(this).map(([key, value]) => [key, reference(value)]),
      );
    }
  }

  /** One end of a connection. */
  class Endpoint {
    toString() {
      return (this.port ?? this.instance).path;
    }
    toJSON() {
      return this.toString();
    }
  }

  const isReference = (value) =>
    value instanceof Element || value instanceof Endpoint;

  function reference(value) {
    if (Array.isArray(value)) return value.map(reference);
    return isReference(value) ? value.toString() : value;
  }

  // Each element's number, by which Rust knows it (`ModelData::places`). What
  // has none is not part of the model, whatever a script makes it look like.
  const numbers = new Map();
  const elements = (list) =>
    list.map(({ own }) => {
      const element = Object.assign(new Element(), own);
      numbers.set(element, numbers.size);
      return element;
    });

  const systems = elements(data.systems);
  const components = elements(data.components);
  const ports = elements(data.ports);
  const connections = elements(data.connections);
  const protocols = elements(data.protocols);
  const messages = elements(data.messages);

  const pick = (from, ids) => Object.freeze(ids.map((id) => from[id]));
  const one = (from, id) => (id === null ? null : from[id]);

  function link(list, sources, refs) {
    list.forEach((element, index) => {
      Object.assign(element, refs(sources[index].refs));
      Object.values(element).filter(Array.isArray).forEach(Object.freeze);
      Object.freeze(element);
    });
  }

  const end = ({ component, port }) =>
    Object.freeze(
      Object.assign(new Endpoint(), {
        instance: components[component],
        port: one(ports, port),
      }),
    );

  link(systems, data.systems, (refs) => ({
    instances: pick(components, refs.instances),
    connections: pick(connections, refs.connections),
  }));
  link(components, data.components, (refs) => {
    const definition = one(components, refs.definition);
    return {
      parent: one(systems, refs.system) ?? one(components, refs.component),
      definition,
      instances: pick(components, refs.instances),
      ports: pick(ports, refs.ports),
      connections: pick(connections, refs.connections),
      ...(definition && { docs: definition.docs }),
    };
  });
  link(ports, data.ports, (refs) => ({
    owner: components[refs.owner],
    protocol: one(protocols, refs.protocol),
  }));
  link(connections, data.connections, (refs) => ({
    parent: one(systems, refs.system) ?? one(components, refs.component),
    from: end(refs.from),
    to: end(refs.to),
    protocol: one(protocols, refs.protocol),
    realizedBy: pick(connections, refs.realizedBy),
  }));
  link(protocols, data.protocols, (refs) => ({
    messages: pick(messages, refs.messages),
    encapsulates: pick(protocols, refs.encapsulates),
  }));
  link(messages, data.messages, () => ({}));
  messages.flatMap((message) => message.fields).forEach(Object.freeze);

  // Everything placed in a system, at any depth. What a definition holds is
  // reached through the definition.
  const instances = [];
  const placedConnections = [];
  function walk(scope) {
    for (const connection of scope.connections) placedConnections.push(connection);
    for (const instance of scope.instances) {
      instances.push(instance);
      walk(instance);
    }
  }
  systems.forEach(walk);

  globalThis.project = Object.freeze({
    ...data.project,
    authors: Object.freeze(data.project.authors),
    systems: Object.freeze(systems),
    components: Object.freeze(
      components.filter((c) => c.kind === "component" && c.parent === null),
    ),
    instances: Object.freeze(instances),
    connections: Object.freeze(placedConnections),
    protocols: Object.freeze(protocols),
  });

  // ── What a script says ─────────────────────────────────────────────────────

  const problem = (level) => (message, element) => {
    if (element !== undefined && !numbers.has(element)) {
      throw new TypeError(
        `report.${level}(message, element): the element must be part of \`project\``,
      );
    }
    host.problem(level, text(message), numbers.get(element));
  };

  globalThis.report = Object.freeze({
    error: problem("error"),
    warning: problem("warning"),
  });

  globalThis.output = Object.freeze({
    file(name, content) {
      host.file(
        text(name),
        typeof content === "string"
          ? content.toWellFormed()
          : text(JSON.stringify(content, null, 2)),
      );
    },
  });

  function show(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value}\n${value.stack}`.trimEnd();
    if (typeof value !== "object" || value === null || isReference(value)) {
      return typeof value === "symbol" ? value.toString() : `${value}`;
    }
    if (value instanceof Map) return `Map ${show([...value])}`;
    if (value instanceof Set) return `Set ${show([...value])}`;
    try {
      return JSON.stringify(
        value,
        function (key, inner) {
          return isReference(this[key]) ? this[key].toString() : inner;
        },
        2,
      );
    } catch {
      return `${value}`; // a cycle, or a BigInt
    }
  }

  const print =
    (level) =>
    (...values) =>
      host.log(level, text(values.map(show).join(" ")));

  globalThis.console = Object.freeze({
    log: print("log"),
    info: print("log"),
    debug: print("log"),
    warn: print("warning"),
    error: print("error"),
  });

  // ── The same result on every run ───────────────────────────────────────────

  const unavailable = (name) => () => {
    throw new Error(
      `${name} is not available: a script gives the same result on every run`,
    );
  };
  Object.defineProperty(globalThis, "Date", { get: unavailable("Date") });
  Math.random = unavailable("Math.random()");
});
