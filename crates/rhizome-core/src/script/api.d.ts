// What a project script (`scripts/*.js`) can use besides the JavaScript
// language itself. The Code page completes and checks scripts with this file;
// `api.js` implements it, and `SPEC/scripts.md` explains it.

/** The compiled model. Read-only: a script cannot change the project. */
declare const project: Project;

/**
 * Says what is wrong with the project. The script goes on afterwards, so it
 * can report everything it finds in one run.
 */
declare const report: {
  /**
   * Reports an error: the script fails.
   * @param element The part of the model it is about, to link to its line.
   */
  error(message: unknown, element?: ModelElement): void;
  /**
   * Reports a warning: the script can still pass.
   * @param element The part of the model it is about, to link to its line.
   */
  warning(message: unknown, element?: ModelElement): void;
};

declare const output: {
  /**
   * Adds a generated file to the output of the run. Writing the same name
   * again replaces the file. Nothing is saved to the project.
   * @param name A file name without a directory, such as "parts.csv".
   * @param content Text, or a value to write as JSON.
   */
  file(name: string, content: unknown): void;
};

/** Prints to the log of the run. */
declare const console: {
  log(...values: unknown[]): void;
  info(...values: unknown[]): void;
  debug(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
};

interface Project {
  /** Without a name in the `project` block, that of the project's folder. */
  readonly name: string;
  readonly fullName: string | null;
  readonly description: string | null;
  readonly version: string;
  readonly authors: readonly string[];
  readonly systems: readonly System[];
  /** The `component` blocks: the definitions, not where they are placed. */
  readonly components: readonly Component[];
  /** Every component placed in a system, at any depth. */
  readonly instances: readonly Component[];
  /** Every connection inside a system, at any depth. */
  readonly connections: readonly Connection[];
  readonly protocols: readonly Protocol[];
}

type ModelElement =
  System | Component | Port | Connection | Protocol | Message;

/** What every part of the model has. As text, it is its `path`. */
interface Common {
  /** The name of its block, such as "battery". */
  readonly label: string;
  /** Where it is in the model, such as "mission/drone/battery". */
  readonly path: string;
  readonly fullName: string;
  readonly tags: readonly string[];
  /** The file that declares it. */
  readonly file: string | null;
  readonly line: number | null;
  toString(): string;
}

interface System extends Common {
  readonly kind: "system";
  readonly icon: string | null;
  /** The text of its documentation file. */
  readonly docs: string | null;
  /** What is placed directly in it. */
  readonly instances: readonly Component[];
  readonly connections: readonly Connection[];
}

interface Component extends Common {
  /** "component" for a definition, "instance" for one that is placed. */
  readonly kind: "component" | "instance";
  readonly icon: string | null;
  readonly level: number;
  readonly leaf: boolean;
  /** The text of its documentation file. */
  readonly docs: string | null;
  /** What it is placed in; null for a definition. */
  readonly parent: System | Component | null;
  /** What it is an instance of; null for a definition. */
  readonly definition: Component | null;
  /** What is placed directly in it. */
  readonly instances: readonly Component[];
  readonly ports: readonly Port[];
  /** The connections directly in it, not those that lead to it. */
  readonly connections: readonly Connection[];
}

interface Port extends Common {
  readonly kind: "port";
  readonly owner: Component;
  readonly protocol: Protocol | null;
  /** The protocol as written, also when no such protocol is defined. */
  readonly protocolName: string | null;
  readonly role: string | null;
  readonly external: boolean;
  readonly required: boolean;
}

interface Connection extends Common {
  readonly kind: "connection";
  readonly level: number;
  /** Whether it leads from a component's own port to a part inside it. */
  readonly delegation: boolean;
  readonly parent: System | Component | null;
  readonly from: Endpoint;
  readonly to: Endpoint;
  readonly protocol: Protocol | null;
  readonly realizedBy: readonly Connection[];
}

/** One end of a connection. As text, it is the path of its port. */
interface Endpoint {
  readonly instance: Component;
  readonly port: Port | null;
  toString(): string;
}

interface Protocol extends Common {
  readonly kind: "protocol";
  readonly roles: readonly string[];
  readonly leaf: boolean;
  readonly messages: readonly Message[];
  readonly encapsulates: readonly Protocol[];
}

interface Message extends Common {
  readonly kind: "message";
  readonly fields: readonly Field[];
}

interface Field {
  readonly label: string;
  readonly fullName: string;
  readonly type: string;
  readonly unit: string;
  readonly required: boolean;
}
