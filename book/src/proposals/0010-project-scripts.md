# 0010: Project scripts

- **Status:** review
- **Author:** @wint3rmute
- **Created:** 2026.12.27

A prototype is on `main`.
[`SPEC/scripts.md`](https://github.com/Wint3rmute/Rhizome/blob/main/SPEC/scripts.md)
describes it in full, and `examples/drone/scripts/` has scripts to try.

## Motivation

The compiler checks every project for the same things. It cannot know a rule that
only one project has, such as "only the API may use the database":

```hcl
system "shop" {
  # The three components and their ports are left out.

  connection "orders" {
    from = "api/db"
    to   = "database/sql"
  }

  connection "statistics" {
    from = "website/db" # breaks the rule
    to   = "database/sql"
  }
}
```

`statistics` compiles like any other connection, so somebody has to notice it in
review.

A project cannot generate files from its model either. Whoever needs all
connections in a spreadsheet copies them by hand, and again after every change.

## Design

A project can hold scripts written in JavaScript:

```text
project/
├── main.hcl
└── scripts/
    ├── connections.js     an automation: somebody runs it
    ├── lib/
    │   └── table.js       code that scripts import
    └── validators/
        └── db.js          a validator: runs whenever the project compiles
```

### Validators

This validator checks the rule from above:

```js
for (const connection of project.connections) {
  const { from, to } = connection;
  if (to.instance.label === "database" && from.instance.label !== "api") {
    report.error("Only the API may use the database", connection);
  }
}
```

Each problem becomes a compiler warning on the line of the element it names:

```text
⚠ W028  main.hcl:9  Only the API may use the database (`scripts/validators/db.js`)
```

An exception becomes a warning too, but it ends the script at the first problem.

### Automations

Any other script directly in `scripts/` runs when somebody presses **Run** on the
Code page. This one makes a table of all connections:

```js
const rows = project.connections.map(({ from, to }) => `${from},${to}\n`);
output.file("connections.csv", rows.join(""));
```

The page shows the file, ready to copy or download, and what the script reported
and printed. Nothing is saved to the project.

### API

| Name | Purpose |
|---|---|
| `project` | The compiled model, read-only |
| `report.error()`, `report.warning()` | Report a problem |
| `output.file()` | Add a generated file |
| `console.log()` | Print |

### Where scripts run

Rhizome ships [QuickJS](https://quickjs-ng.github.io/quickjs/), a small JavaScript
engine, as part of `rhizome-core`, so the CLI and the browser run scripts the same
way. A script has no access to files, the network, the clock or random numbers, so
the same model gives the same result everywhere.

| | Validators | Automations |
|---|---|---|
| CLI and language server | Yes | No |
| Web app, in the browser | Yes | Yes |
| Web server, with its REST API and MCP | No | No |

Validators start by themselves for everyone who opens a project, so no script is
trusted. One that takes more than 50 million steps, 30 seconds or 64 MB of memory
is stopped and fails. The web server runs none: anyone who can open a project could
use up the server's CPU, and a flaw in the engine would be a flaw in the server.

## Diagnostics

| Code | Warning level | Condition |
|---|---|---|
| `W028` | Business | A validator reported a problem or ended with an exception |

## Scoring and views

No change to either.

## Compatibility

Existing `.hcl` files parse and serialize as before. If a project already has
`.js` files in `scripts/validators/`, Rhizome now runs them.

## Alternatives

- HCL expressions, like Terraform's `validation` blocks. They suit simple
  conditions, but not a rule that follows connections through the system, and they
  cannot generate files.
- The browser's own engine, with Node.js for the CLI. Results could differ, since
  JavaScript leaves the last digits of `Math.sin()` and others to the engine, and
  scripts in the browser could reach the network.

## Open questions

- Should the CLI run automations too, so that CI can generate files?
- Should an automation be able to save its files to the project?
