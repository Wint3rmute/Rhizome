![Rhizome: the lockup and tagline beside two screenshots of the app](media/renders/video/rhizome-remotion-social-satellite-light.jpg)

# Rhizome: Systems architecture modeler

Rhizome models the architecture of your system. From a single unified model,
it derives system views, presenting your system from different engineering
perspectives. The Rhizome compiler checks your system model on all levels of
precision, from a business-level description, all the way to a byte-by-byte
interface definition.

Rhizome is a code-first
[Model-based Systems Engineering](https://en.wikipedia.org/wiki/Model-based_systems_engineering)
tool. Despite being code-driven, it has a friendly and productive user
interface.

## Try it out

```
docker run -v ./rhizome_data:/data -p 3000:3000 ghcr.io/wint3rmute/rhizome:latest
```

# Core ideas

Your architecture needs a vefification model. You test your software, harware,
mechanics, right? Yet, you rely on draw-io diagrams for high-level architecture?
Rhizome bridges the gap between architactural models and what gets built using
those models by applying the same verification rigors to the architecture model.

**Code-first modeling:** components, interfaces, and messages live in plain
HCL (in the end it looks quite similar to Terraform).

**Completion score:** `rhizome score` measures how fully a system is decomposed.
Sketch a high-level architecture first, fill in details over time, and track
progress numerically:

```
Components:  8/12 complete  (66.7%)
Interfaces:  3/7  complete  (42.9%)
Messages:    5/10 complete  (50.0%)
Overall:     16/29           55.2%
```

**Definable views:** `view` blocks define filtered perspectives on the same
model, rendered by the web application. Show only power paths, zoom into one
subsystem, or hide low-level wiring for a stakeholder review, all without
touching the model itself:

```hcl
view "power-paths" {
  system = "quadcopter"
  filter { include_tags = ["power"]; show_messages = false }
}
```

## Usage


`rhizome web` is an HTTP server (axum) that serves the compiled web editor and
stores its projects. By default it keeps every project and its whole history
in a SQLite database, `rhizome-data/rhizome.db` (`--data-dir` moves it). In
folder mode every project is a plain directory of HCL files instead, which you
can edit on disk and in the browser at the same time:

```
rhizome web                         # serves UI on 127.0.0.1:3000
rhizome web --addr 0.0.0.0:8080     # custom bind address
rhizome web --data-dir /data        # keep the database in /data
rhizome web --folder examples       # serve a directory of projects
```

In database mode visitors need no sign-up: their first change makes a guest
account, and their projects live under `/projects/<username>/`. On first start
the server logs a one-time setup link (`/setup#…`) that creates the admin
account. `rhizome users` lists, adds and deactivates accounts and prints
sign-in links. MCP clients need a personal access token, made on the
`/settings/tokens` page, to change projects.

Projects are public by default. Their owners can make them internal (every
signed-in account) or private, and give people or groups the Viewer, Editor
or Owner role on the project's settings page. Groups (`/groups`, made by
admins) own projects together under `/projects/<group>/`. Renamed and moved projects keep
answering at their old address.

### Cli

```
rhizome check [path]   # parse and validate
rhizome score [path]   # print completion report
rhizome build [path]   # check + score (default)
rhizome fmt [path]     # format .hcl files in place
rhizome watch [path]   # rebuild on file changes
rhizome render [path]  # draw diagrams as SVG or PNG files
rhizome web            # serve the web editor over HTTP
rhizome users          # manage the web server's accounts
```

See `SPEC.md`, `SPEC/`, and `examples/` for the full specification and worked
examples.

# AI usage disclaimer

This project is:

- [ ] Vibe-coded AI slop
- [ ] Prime example of meticulous application of agentic engineering principles

..please select an option which better resonates with your stance on AI.

Seriously though, Rhizome is written almost entirely by various coding agents.
It's a personal project, using coding agents was a goal from the start. In fact,
I believe that a project of this scope wouldn't be possible to build by a single
person. However, I respect my users - documentation, errors, user interface,
**everything the user sees will be human-written by the 1.0 release**. Right
now, it's mostly human-written with some AI placeholders here and there, YMMV.


## Development commands

See the [Justfile](Justfile).

## Misc links

- [WASM Bindgen Guide](https://wasm-bindgen.github.io/wasm-bindgen/introduction.html):
  search engines are not finding it for some reason...
