# Project Scripts

> **Status:** prototype. The API can still change.

A project can hold JavaScript files that check its model against rules of its
own, or generate something from it, such as a parts list. They live in
`scripts/`:

```
project/
├── main.hcl
└── scripts/
    ├── check-power.js
    ├── interface-table.js
    ├── lib/
    │   └── table.js
    └── validators/
        └── sensor-links.js
```

A script is a `.js` file directly under `scripts/`, which people run, or
directly under `scripts/validators/`, which runs whenever the project compiles
(`rhizome_core::is_script_source`). Files in other subfolders hold code that
scripts share. Scripts never change the model or its score.

## Running a script

Open a script on the Code page and press **Run** or Ctrl/⌘+Enter. The output
shows below the editor: the problems the script reported, the files it generated
and what it printed. A problem that names a part of the model links to its line.
Of more than 1,000 problems, files or lines, the first 1,000 and the last are
shown.

Scripts run in the browser, in a Web Worker, on the project as it is in the
editor, saved or not. The web server has no route that runs them: everyone who
can open a project could use its CPU, and the engine is C code that would run in
the server's own process.

A script sees a model that compiles. While the model has errors, a run fails
with the first of them. It also fails without a `main.hcl`.

## Validators

Every script in `scripts/validators/` runs when the project compiles, in the
order of the file names. Each problem it ends up with, be it a
`report.error()`, a `report.warning()` or an exception, is a compiler warning
with the code [W028](diagnostics/W028.md):

```
⚠ W028  main.hcl:105  mission/drone/gps has no tags (`scripts/validators/tags.js`)
```

The warning is on the line of the model element that the problem names, and says
which validator found it; otherwise it is in the script. Its message is the
script's text on one line. Only `` `code` `` is marked up in it, no other
Markdown. It is reported at every [warning level](warning-levels.md) and does not
make a model invalid; with `--strict`, `rhizome check` fails on it like on any
other. What a validator prints and the files it generates are dropped. To see
them, open the validator on the Code page and run it.

Validators do not run while the model has errors, or without a `main.hcl`.
Errors in views and Flows do not count.

There is an end to what they can take, as they start by themselves for everyone
who opens the project:

- They share the 30 seconds that a script has ([Limits](#limits)), and a project
  can have 100 of them. One warning names the first that did not run, and says
  how many more there are.
- Of each, the first 100 problems are warnings, and the last one. One more
  warning says how many are left out. A message ends after 1,000 characters.

| Where                             | When validators run                                                   |
| --------------------------------- | --------------------------------------------------------------------- |
| `rhizome check`, `score`, `build` | Every time                                                            |
| `rhizome watch`                   | Every time, also after a change in `scripts/`                         |
| `rhizome lsp`                     | When a file is opened, closed, saved or changed on disk               |
| Web app                           | In the browser, 0.4 seconds after the last change                     |
| Web server                        | Never: not for its REST API, and not for the MCP tool `check_project` |

`rhizome_core::compile` leaves them out for the sake of the web server. Callers
that may run scripts add `rhizome_core::run_validators`.

## Checking the model

`report.error(message, element?)` reports a problem and makes the script fail.
`report.warning(message, element?)` reports one that does not. Neither ends the
script, so one run finds everything. `element` is any part of `project`; the
problem then points at the line that declares it.

```js
for (const port of project.instances.flatMap((instance) => instance.ports)) {
  if (port.required && port.protocol === null) {
    report.error(`${port} needs a protocol`, port);
  }
}
```

An exception that the script does not catch also makes it fail, at the
script's own line. `throw new Error("…")` is enough for a check that stops at
the first problem.

## Generating files

`output.file(name, content)` adds a file to the output, where it can be read,
copied and downloaded. Text is written as it is, any other value as JSON. The
file is not saved to the project.

```js
output.file(
  "parts.csv",
  project.instances.map((part) => `${part.path},${part.fullName}\n`).join(""),
);
```

`console.log`, `info`, `debug`, `warn` and `error` print to the log.

## Sharing code

Scripts are JavaScript modules. They can `import` from every `.js` file under
`scripts/`, at any depth (`rhizome_core::is_script_module`), also with a dynamic
`import()`:

```js
import { csv } from "./lib/table.js";

output.file("parts.csv", csv(project.instances.map((part) => [part.path])));
```

- The path is relative to the importing file, starts with `./` or `../` and
  names the whole file, with `.js`. There are no packages.
- Each file is evaluated once per run, however many files import it. It has the
  same globals as the script.
- An exception points at its line in the file it was thrown from.
- **Run** is there only for scripts, not for the files they share.

## The model

`project` holds the compiled model. It is read-only.

| Property                                                | What it holds                                              |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| `name`, `fullName`, `description`, `version`, `authors` | The `project` block                                        |
| `systems`                                               | The systems                                                |
| `components`                                            | The `component` blocks: the definitions                    |
| `instances`                                             | Every component placed in a system, at any depth           |
| `connections`                                           | Every connection inside a system, at any depth             |
| `protocols`                                             | The protocols, each with its `messages` and their `fields` |

Without a `name` in the `project` block, `project.name` is the name of the
project's folder. In the web app, that is the last part of the project's address.

The parts refer to each other as objects: `connection.from.port.owner` is the
component at one end, `instance.definition` the block it was made from. Every
part has a `label`, a `path` (`mission/drone/battery`), a `fullName`, `tags`,
and the `file` and `line` that declare it. In text and in JSON a part stands
for its path. The `docs` of a system or component are the text of the
documentation file with its name: one directly in `docs/`, or else the first in
the order of the paths.

[`api.d.ts`](../crates/rhizome-core/src/script/api.d.ts) lists every property.
The Code page completes and checks scripts with it.

## The language

Scripts are run by
[QuickJS-NG](https://quickjs-ng.github.io/quickjs/) through
[rquickjs](https://github.com/DelSkayn/rquickjs). `await` works at the top
level. There is no access to files, the network, timers or the page.

The engine is compiled into `rhizome-core`, natively and as WebAssembly. A
script gives the same result on both, and on every run:

- `Date` and `Math.random()` throw an exception.
- `Math` and `**` use the same code on every platform (`script/math.rs`) in
  place of the platform's C library, since those disagree in the last digit:
  glibc's `sinh` and the one in WebAssembly do for one number in five.
- `crates/rhizome-core/tests/scripts/runs.json` records the output of every
  example script and of one that exercises the language. The Rust tests compare
  the native engine with it, the web tests the one in the WASM package.

## Limits

| Limit        | Value                           |
| ------------ | ------------------------------- |
| Steps        | 50 million loop turns and calls |
| Time         | 30 seconds                      |
| Memory       | 64 MB, not counting the model   |
| Nested calls | About 230                       |
| Output       | 4 MB of messages, log and files |

A script that reaches a limit fails with an error, and keeps what it reported
until then. It can catch the exception for too many nested calls and go on. After
any other limit it has failed, whatever it does.

- Steps are counted the same way everywhere. Time only matters to a script whose
  steps are slow, such as copying long strings.
- In the browser, the page ends the worker when the time is up, and what the
  script reported is lost. **Stop** does so earlier.
- The native engine looks at the clock every 10,000 steps, and not at all inside
  a built-in function. If a validator is still running a second after the limit,
  Rhizome goes on without it, and what it reported is lost. The validator keeps
  its thread, so `rhizome watch` and `rhizome lsp` run no other one until it ends
  or you restart them.
- Each message, line and file counts 64 bytes on top of its text and name.
- Nested calls are few because of Safari, which gives a Web Worker 512 KB of
  stack. A call through a built-in function such as `sort()` or `replace()`
  takes as much as five. The native engine allows a few more calls, between 260
  and 320 depending on the platform.
- Deeply nested text, given to `JSON.parse()` for example, can use up the
  browser's stack before the engine notices. The script then fails with the same
  error as for nested calls, but without a line and without its log.
- `crates/rhizome-core/tests/scripts/runaway.json` has a script for every way to
  reach a limit. The Rust tests run them natively, also as validators, and the
  web tests with the WASM package.
