## Unreleased

### Feat

- **web**: add diagnostics toggle and warning badges to Inventory
- **web**: center warning badges on component corners and toggle them from the toolbar
- **web**: show diagnostics on hover for components and connections

### Fix

- **web**: show G and F shortcut hints on the Inventory diagram toolbar
- **web**: open connection diagnostics only on label hover
- **web**: keep warning marks steady and avoid false unused-port hints on wires
- **web**: match diagram diagnostics to comment popups and hide source locations
- **server**: report rhizome_live_sockets as 0 before any client connects

## 0.28.0 (2026-12-31)

### Feat

- **web**: shorten hop labels and confirm removal from a connection’s route
- **web**: switch or create ports in the connection inspector
- **web**: drag a connection to move both its ports and keep the line straight
- **mcp**: let AI agents look at views and connection breakdowns as images
- **web**: inspect and edit routing hops in Connections
- **media**: add fiber and satellite social previews
- **web**: resize the text editor in rich text mode too, and use the same one for Inventory docs

### Fix

- **server**: reject oversized and ambiguous Sentry envelope headers
- **web**: stop the save status flickering between saving and saved
- **web**: keep the bottom bar's network status at one width
- **web**: stop showing the last project in the tab title after leaving it
- **web**: offer to remove a definition's own port when deleting its delegation
- **web**: show warnings in a connection's breakdown also when it isn't declared in main.hcl
- **web**: preserve connection selection and panel preferences through edits
- **web**: handle pending scroll events when leaving Connections
- **web**: point the New Connection dialog's arrow the way the canvas will draw it
- **cli**: say why `rhizome render` can't make a PNG instead of calling it too large
- **cli**: warn about boxes and notes without a size in a view (W029)
- **web**: keep a view file that has a syntax error instead of emptying it
- **cli**: show the release and commit in `rhizome --version`

### Refactor

- **web**: use one timeline for all connection realizations
- **web**: share undoable model edits between Inventory and Connections

### Perf

- **web**: load faster from a self-hosted server by compressing the app
- **web**: download the compiler only once when you run project scripts

## 0.27.0 (2026-12-28)

### Feat

- **web**: let users collapse the diagram list in Modeling
- **web**: keep browsing on the left and inspection on the right
- **cli**: draw connection breakdowns with `rhizome render --connection`
- **cli**: draw views as SVG or PNG files with `rhizome render`

### Fix

- **web**: keep inventory tour controls reachable and allow undo after filtering
- **web**: move cinematic controls to the bottom of the left sidebar
- **web**: keep component names from jumping when a view switch is interrupted
- **web**: stop some protocols from breaking the connection breakdown
- **web**: make room for long warnings in a connection breakdown
- **web**: keep the box that was placed last on top after a reload
- **web**: show projected connections in embeds, the overview gallery and inventory
- **web**: draw arrows from the provider to the consumer, and both ways between peers
- **web**: put ports in Flows on the same side as in the editor

### Perf

- **web**: keep diagrams with many notes smooth while you drag, zoom or switch views

## 0.26.0 (2026-12-27)

### Feat

- **web**: show a notification when someone else or an AI locks the open project
- **examples**: show the drone example's diagrams in the mission system
- **server**: count API requests per user and for unauthenticated callers in the Prometheus metrics
- **web**: show names and warnings in a connection breakdown as in the rest of the app
- **web**: rename inventory description tab to docs
- **web**: open the first Flow or connection when you enter Flows or Connections
- **web**: show in the diagram's right-click menu that a double-click adds a component
- turn a project's own checks in scripts/validators into compiler warnings
- **web**: share code between scripts with import
- **web**: run the open script with Ctrl/Cmd+Enter
- **web**: run your own JavaScript checks and generators on a project

### Fix

- **web**: make collapsed side panels narrower
- **web**: stop cutting off the frame of names in the diagnostics list
- **web**: make the diagnostics status bar fully clickable
- **web**: keep diagnostics resize handle visible when scrolling
- **web**: add a new component from the empty canvas menu to the system, not to the selected component
- **cli**: name a project after its folder also when you run Rhizome inside it
- **web**: stay in the revision or baseline you look at when you follow a warning to its line
- **web**: show what you change in Modeling after you edited the same file in Code
- **cli**: keep control characters in a project's names from reaching the terminal

## 0.25.0 (2026-12-27)

### Feat

- **web**: show an icon for each project visibility
- **web**: resize or hide the connection breakdown's details
- **web**: draw connections as solid lines in every diagram
- **web**: find connections with Ctrl-K on the Connections page
- **media**: showcase diagram comments in the social preview
- **web**: animate the breakdown when you switch connections or visible layers
- **web**: draw a connection's breakdown as a diagram with component boxes and ports
- **web**: browse connections and trace their hops and blockers

### Fix

- **web**: find Ctrl-K rows by text far into a long name
- **web**: support lint on pre-BMI2 CPUs

## 0.24.0 (2026-12-25)

### Feat

- **web**: choose who can see a new project when creating it
- **web**: write a new comment right at its pin on the diagram
- **web**: show the realizations of a connection as rows that open for details
- **web**: pulse the connections that realize the selected one on the canvas
- **web**: offer only valid connections when adding a realization, the ones on the route first
- **core**: let a connection be realized by hops through routers, VPN servers or message brokers
- **core**: let a connection be realized over its own protocol, such as HTTP through a proxy
- **core**: let two protocols carry each other, as IP and a VPN do
- **web**: put the Flow player at the bottom of the screen on phones
- **web**: show history as a list with icons that opens for details

### Fix

- **web**: show a connection's realizations across the full inspector width
- **web**: start typing in a new comment even right after closing another
- **web**: show the component name in the documentation popup when it has no full name
- **web**: keep the open mobile sidebar above the page's own toolbars
- **web**: keep monospace text for identifiers and code only
- **web**: use one look for faded text, selected items, hover and statuses
- **web**: flip the arrow of an open history entry when reduced motion is on
- **web**: keep unchanged annotations still when moving within one view
- **web**: render Markdown in comments quoted in activity and notifications
- **server**: delete a project's activity history when it is purged

## 0.23.0 (2026-12-23)

### Feat

- **web**: save edits the server missed as soon as it is back
- **web**: ask before closing a page with edits the server has not saved
- **web**: pan, pinch-zoom and drag diagrams by touch on tablets
- **web**: add comments with the C key instead of new components
- **web**: write component docs, Flow steps and canvas notes as rich text
- require every view to have its own name
- **web**: format comments as you write them, or switch to Markdown
- **web**: show who else has the project open in the navbar
- **web**: make Markdown headings, code, links and tables stand out in the editor
- **web**: reply to a comment thread straight from its popup on the diagram
- **server**: show edits made on disk in folder mode without a reload
- **server**: keep your project lock through a reload or a short network drop
- **web**: show new comments, activity and notifications at once
- **web**: show the live connection in the status bar, with a details popup
- **web**: show other people's edits, the lock and deletions at once

### Fix

- **web**: say when the server can't be reached instead of switching to projects kept in the browser
- **web**: stop waiting for a server that hangs after 30 seconds
- **web**: show other people's changes after a reconnect even when there was nothing left to save
- **web**: keep showing "Not saved" while an edit is still waiting, also after another was refused
- **web**: rename a new project after a lost connection without making a second one
- **web**: open the existing project when someone else created it first, and keep your files
- **web**: keep unsaved edits when loading a project is interrupted
- **web**: never save half of an undo after a lost connection
- **web**: never overwrite someone else's change with an edit typed before it was shown
- **web**: offer to save edits as a new project when theirs is gone, instead of mixing them into another one
- **server**: never delete files already in a folder when creating a project there
- **cli**: serve live updates only to pages of the server's own address
- **web**: keep saying that edits are not saved after renaming their project
- **web**: bring in others' changes that arrive while a save is waiting for the connection
- **web**: never save into another project that took over an address
- **web**: undo and redo a change over several files completely or not at all
- **web**: never overwrite someone else's change with an edit made before it
- **web**: never lose files when the connection drops while a project loads
- **web**: send replies from the diagram once and pick mentions with the mouse
- **web**: always underline warnings when a file opens in the Code editor
- **web**: keep notifications and threads current after a slow or failed refresh
- **web**: don't show what you have open to viewers of another project
- **web**: keep the lock and the newest state across reconnects
- **web**: sync files whatever their name
- **web**: don't say "Project Saved" before an edit is saved
- **web**: follow projects that others rename, move or delete
- **web**: show other people's changes when you switch pages
- **web**: redo right after an undo while it is still saving
- **web**: don't undo other people's changes together with your own
- **web**: show changes made by other programs while you are editing
- **server**: stop live updates as soon as someone loses access or signs out
- **web**: keep images and other non-text files when saving to a project folder
- **web**: don't overwrite other people's edits after a rename or when closing a tab
- **web**: don't lose or overwrite edits when the connection drops during a save
- **web**: keep other people's edits when a save of yours is refused
- **web**: update diagnostics after deleting or renaming a file in Code
- **web**: don't load remote images in descriptions, docs and comments
- **server**: report Flow problems when checking a project over MCP
- **web**: leave Flow shortcuts alone while typing in any text box
- **web**: retry the live connection when an attempt hangs
- **web**: refuse a save over a change the page has not loaded yet

### Refactor

- **web**: split the Flows workspace into playback and edit controllers
- **web**: return the step to show from a Flow edit
- **web**: style highlighted routes through classes the canvas sets
- generate the Flow types for TypeScript from Rust
- say when a Flow step names no view
- **web**: resolve a Flow step once when drawing it
- take connection addresses and display names from one rule
- **web**: name the two highlight kinds one way
- compute a delete's Flow targets in the core for web and MCP
- **web**: read Flow files through one function
- follow renames to views and Flows with one core function
- give Flow files their own module
- keep one rule for a key lying inside another
- build a connection's address in one place

### Perf

- **web**: save a project without waiting for saves of other projects
- **web**: keep up with changes in large projects without freezing
- list removed Flow targets in linear time
- **web**: save and reload only the files that changed
- **web**: save diagram moves sooner, 100 ms after the last change

## 0.22.0 (2026-12-21)

### Feat

- **web**: list Flow files with syntax errors in the Flows sidebar
- **flows**: name a Flow by its file and show its full_name as the title
- **cli**: report Flow diagnostics for broken views, steps and highlights
- **web**: make Cinematic mode an app-wide setting
- **web**: pin Flows toggles to a sidebar footer and add Cinematic mode
- **web**: drop the Exit button from the Flow player
- **web**: fade a Flow step's highlights in 500ms after the camera lands
- **web**: join the documentation popup to the cursor with a line, like a comment's popup
- **web**: add a Show documentation popups toggle to the Flow list
- **web**: give documentation and comment popups one look, opening after the pointer rests for 500ms
- **web**: open a comment thread on hover and show the focused pin in the accent colour
- **web**: apply a Flow step's zoom when the slider is let go
- **web**: show comment threads and component docs on hover while playing a Flow
- **web**: list and switch between Flows from the command palette on the Flows page
- **flows**: zoom a Flow step's camera from 0.5x to 10x
- **web**: make Flow highlights stand out and tidy the Flows page
- **web**: play and edit Flows on one Flows page
- **flows**: follow renames in Flow steps and list the steps a delete affects
- **web**: reorganize project settings
- **web**: share one undo history across Modeling and Inventory
- **web**: make F always zoom to fill by removing the cycle font shortcut
- **web**: animate Zoom to fill with the view transition
- **web**: remove the Admin area page, the sidebar already links to its pages
- **web**: move History and Threads to the navbar and project actions to Settings
- **web**: pulse a Flow step's highlights and dock its controls top-left
- **web**: replace Explore with Flows in the navbar
- **web**: play project Flows step by step on their views
- **web**: load Flow files from projects
- **core**: parse and format Flow files
- **web**: let admins manage every project
- **server**: expose per-table SQLite size metrics

### Fix

- **web**: keep the Cinematic Flows view from drawing over the sidebar
- **web**: keep the Modeling URL naming the open view when the view list loads late
- **web**: highlight a Flow connection's label together with its route, after the camera lands
- **web**: draw the documentation popup's line as thick as a comment popup's
- **web**: move the camera once per Flow step and fade highlights in a second after it lands
- **web**: frame each Flow step the same way whether you step forwards or backwards
- **web**: stop Flow steps replaying their transition in a loop
- **web**: end a Flow on a disabled Finished button instead of leaving it
- **web**: glide the camera between Flow steps on the same view
- **web**: show a Flow step's whole view when it fits nearly as large
- **web**: frame a Flow step's highlights larger, beside or below the step card
- **threads**: stop comments from loading images and other remote media
- **web**: stop the Code page editor failing to load in Firefox
- **threads**: keep deleted comment text out of the activity feed and inbox
- **web**: move the camera straight to the fitted view when zooming to fill
- **web**: give every sidebar page the same content width
- **web**: quieter projects page with muted tips and lighter secondary actions
- **web**: style the projects page like the other sidebar pages
- **web**: overlay mobile navigation above page content

### Refactor

- **web**: drop the old Explore page and its link redirect

## 0.21.0 (2026-12-18)

### Feat

- **server**: expose per-table SQLite size metrics
- **web**: show tag chips in component documentation and diagram previews
- **web**: drag your thread pins between components and the canvas
- **web**: fade resolved pins when toggling Show resolved
- **web**: show circular thread pins with accent-colored component outlines
- **web**: show resolved pins alongside resolved sidebar threads
- **web**: keep Show resolved available at the bottom of the threads sidebar
- **web**: show thread pins from the Modeling command palette
- **web**: fade diagram pins when toggling Threads
- **web**: resolve and reopen threads directly on the diagram
- **web**: fade thread pins when switching diagram views
- **web**: start a discussion by right-clicking the diagram
- **web**: show thread pins by default and open the sidebar on demand
- **web**: read discussions directly from diagram pins
- **web**: import projects from zip archives
- **server**: log HTTP requests with tracing
- **server**: serve Prometheus metrics on an internal listener
- **web**: move project management actions from lists into the project overview
- **web**: show navbar search outside projects on desktop
- **web**: show project activity directly below the views gallery
- **web**: open the project overview from the navbar title
- **web**: add a collapsible application sidebar and an Admin area overview
- **dev**: run Vite and the auto-reloading Rust server with just dev
- **web**: rename Instance settings to Admin area and show a shield icon
- **web**: separate application and project settings
- **web**: show a configurable, dismissible Markdown welcome banner
- **web**: let new projects start in a chosen namespace
- **web**: show who a sign-in link signs in as
- **web**: show what each revision changed in the model on History and in the activity feed
- **cli**: compare the models of two project directories with `rhizome diff`
- **web**: make embed links to a view that work in iframes on other sites, and let admins turn them off
- **server**: share one view of a private project through embed links that can be revoked
- **web**: discuss a view in threads pinned to its nodes and connections, with an inbox for mentions and replies
- **server**: discuss views in threads and get notified of mentions, replies and new roles
- **web**: browse any page at a past revision or baseline, restore revisions and compare on Code
- **server**: browse a project's history, restore revisions and pin baselines
- **server**: log database migrations applied at startup
- **web**: show a project's activity on Overview and the audit trail to admins
- **cli**: keep an audit trail of every change, sign-in and access token
- **cli**: let only admins create groups
- **web**: say username instead of handle, and show the account menu as one panel
- **web**: share projects with people and groups, and follow renamed projects
- **cli**: add groups, project members and private, internal or public projects
- **web**: show who you are, with access tokens, user admin, setup and sign-in pages
- **cli**: add accounts to the web server, with guests, MCP access tokens and an admin
- **web**: restore deleted projects from the trash on the projects page
- **cli**: keep projects and their whole history in a SQLite database by default
- **web**: open projects at /projects/local/<project> and load them one at a time
- **cli**: serve a folder of projects with rhizome web --folder

### Fix

- **web**: keep components opaque during short drags
- **web**: align the Threads and Components sidebar headers
- **web**: match thread connector width to diagram outlines
- **web**: point thread popups above the pin down toward it
- **web**: match thread pins to the default component outline color
- **web**: default thread icons to 20 diagram units
- **web**: center thread pin labels and let users adjust icon size
- **web**: center initials and counts in diagram thread pins
- **web**: pan and zoom thread pins with the diagram
- **web**: keep thread pins the same size when zooming diagrams
- **web**: toggle the threads sidebar from the Modeling command palette
- **web**: hide resolved thread pins until the discussion reopens
- **web**: keep thread indicators at their diagram anchors
- **web**: limit ZIP decompression and release project names after failed imports
- **web**: open project overviews without a missing delete icon error
- **web**: clarify which settings the command palette opens
- **web**: keep the command palette closed when resuming a project
- **web**: show the open project name only in the navbar
- **web**: keep account and administration pages aligned when switching views
- **web**: show “No projects yet” to personal namespace owners and admins
- **web**: show the namespace when creating a project without groups
- **web**: use user and group display names in Command-K project paths
- **web**: show full project paths in Command-K
- **web**: show Edit on new projects without a refresh
- **web**: open projects by clicking anywhere on the card
- **web**: use Inter for generic button labels
- **cli**: restore shell access to Rhizome on Fly.io
- **web**: create a project from an example in one save
- **web**: let a project's name be reused right after deleting it for good
- **web**: sign in straight to projects and show a toast
- **web**: name the account in the sign-in page header
- **web**: stop showing a sign-in link's account after sign-in fails
- **web**: explain to viewers why they can't create baselines and drop the empty menu on the latest revision
- **web**: let you manage a project you just created without reloading the page
- **web**: label the project settings link Edit instead of Share

### Refactor

- **web**: unify Ctrl-K and navbar search behavior across the app
- **web**: use the DaisyUI drawer for application navigation

### Perf

- enable full LTO

## 0.20.0 (2026-12-13)

### Feat

- **web**: open links in diagram notes in a new tab
- **web**: show port roles as eye icon colours in the component tree
- **web**: ask only for a name when creating a component, with the rest under Advanced
- **web**: show component and system icons in the Ctrl-K palette in their model colors
- **web**: publish an agent discovery manifest at /.well-known/ard.json
- **web**: export a project's files as a zip from the Overview page
- **web**: highlight the Overview gallery's Full screen button while maximised
- **web**: add a grid on/off switch to the Overview view gallery
- **web**: capitalize System in the Modeling components panel header
- **web**: show component icons in their colors in the Modeling components panel
- **web**: keep the gallery playing while the pointer is over its footer
- **web**: switch the gallery's cinematic mode with a camera icon button
- **web**: add a full-screen button to the Overview view gallery
- **web**: add a cinematic mode switch to the Overview view gallery
- **web**: offer Cycle theme in the command palette outside a project
- **web**: cycle a node's font size with S
- **web**: lay ports flat in the inspectors instead of boxing each one
- **web**: edit the ports at both ends of a connection from its inspector
- **web**: select a connection by clicking its label on the canvas
- **web**: drop the duplicate H and J keys and the S snap toggle in Modeling
- **web**: list every keyboard shortcut on a help page opened with ?
- **web**: scale node icons with the label font size and animate size changes
- **web**: set a node's label font size per view
- **web**: let diagrams zoom in up to 1600%
- **examples**: offer a Homelab example in place of Social Media Platform
- **web**: keep hand-placed ports in place when resizing a component
- **web**: reverse a connection's direction from the connection inspector
- **web**: show the inspectors' delete buttons in red

### Fix

- **web**: keep the full name, icon, color, border and font set when creating a component
- **server**: warn once instead of logging every unforwarded Sentry envelope
- **web**: ask for names and confirmations in the app's own dialog instead of the browser's
- **web**: draw every component icon in its model colour, with the package placeholder when it has none
- **web**: show empty and failed pages in one style, without italics or exclamation marks
- **web**: keep toolbar toggles the same width and name them by what they toggle
- **web**: show names in inspectors as identifiers and field errors the same way everywhere
- **web**: keep every tag typed in quick succession instead of only the last one
- **web**: give every panel the same header and section headings
- **web**: reach file and component row actions from the keyboard and show status with an icon
- **web**: give search engines a valid robots.txt and a page description
- **web**: fade newly shown ports in at their final spot during view transitions
- **examples**: ship the homelab example without a W008 warning
- word protocol mismatch warnings (W008) the same in every view
- **web**: size every pane title at 15px
- **web**: set the overview Views heading in Inter
- **web**: set overview panel headings in Inter instead of mono
- **web**: fill the whole viewport with the grid in cinematic mode
- **web**: tint only the inline code in a note on Safari, not the whole note
- **web**: stop node labels jumping when a view transition starts
- **web**: show the full definition list when placing an existing component
- **web**: give all Viewer sliders the same length
- **web**: draw the grid crosshairs as thin as the grid lines
- **web**: align the diagram grid and its crosshairs exactly with nodes
- **web**: draw the inner selection frame lighter than the component outline

### Refactor

- **web**: pick from every suggestion list and segmented choice the same way
- **web**: drop the component documentation button from the inspector
- **modeling**: drop the endpoint ports list from the connection inspector
- **web**: draw the diagram canvas from shared pixel-exact primitives

## 0.19.1 (2026-12-10)

### Fix

- **release**: attach the Linux binary before publishing the release

## 0.19.0 (2026-12-10)

### Feat

- **cli**: ship a static Linux binary with every release

### Fix

- **web**: draw proxy port connections with one bend when the inner port faces another axis

## 0.18.1 (2026-12-09)

### Perf

- **web**: animate diagram view transitions with less work per frame

## 0.18.0 (2026-12-09)

### Feat

- **core**: warn about systems missing documentation, not just components
- **server**: serve an auto-generated /llms.txt for LLM clients
- **web**: fade leaving diagram entities out first, arriving ones in last
- **web**: add a Warning level heading to the bottom bar level popup
- **web**: highlight the lock icon in the bottom bar while the project is locked
- **web**: show the lock holder's name in monospace and set the popup's footer apart
- **web**: move the project lock to the bottom bar as a spinning lock toggle
- **web**: rename protocols from the Inventory
- **web**: show the open project's name next to the logo in the navbar
- **web**: press S on the Interfaces page to start typing a search
- **web**: confirm definition renames in the Inventory, listing what changes
- **web**: rename systems from the Inventory, after a confirmation of what changes
- **mcp**: rename a system with the rename_system tool
- **web**: add a Toggle diagnostics action to the command palette
- **web**: allow clearing every scope on the Interfaces page
- **web**: apply the highlighted suggestion on Enter and remember Interfaces filters
- **web**: flag interfaces that name no protocol
- **web**: remove scope chips with Backspace in the Interfaces bar
- **web**: list the interfaces of several components, a chapter each
- **web**: link an interface warning to the code it stems from
- **web**: open an interface's details from its warning badge
- **web**: add an Interfaces page for a component's outward-facing interfaces

### Fix

- **server**: stop dumping binary Sentry payloads into the local log
- **web**: center connection labels and keep them clear of port labels and arrowheads
- **web**: show form labels and panel headings in sentence case
- **web**: restore full-size scrolling backgrounds on the landing and projects pages
- **server**: stop test runs from reporting errors to Sentry
- **web**: keep edits made just before reloading or leaving the page
- **web**: make quick repeated t/b/c/f presses on a node each take effect
- **web**: show code in dialogs with the same inline-code look as documentation
- **web**: open every Interfaces chapter, even one with no external ports
- **web**: use Inter in the Netrunner theme so switching themes no longer shifts text
- **web**: keep view filters and docs in subfolders in step with renames
- **web**: rename a nested instance in every system that places it
- **web**: tidy the Interfaces page's search bar and table
- **web**: add new ports without assuming a protocol

### Refactor

- **web**: drop uppercase from labels, buttons and tags

### Perf

- **web**: reduce allocator contention in the web server under concurrent load
- **web**: serve the landing and projects backgrounds as AVIF/WebP

## 0.17.0 (2026-12-05)

### BREAKING CHANGE

- a component color other than blue, teal, green, amber, red, violet or magenta fails to compile (E023), and Font Awesome icon names draw the `package` placeholder; migrate models with the design system's fa-to-lucide table.

### Feat

- **web**: open and create projects from the Ctrl/Cmd-K menu on the landing page and projects list
- **web**: use modular resizable sidebar on Explore page
- **web**: give every Overview widget the same header style
- **web**: polish the Explore documentation popup
- **lsp**: log why requests are ignored, to stderr
- **web**: rework Overview into columns with a cycling view gallery and a component tree
- **cli**: require main.hcl as the project marker and ignore other .hcl files
- **cli**: show help when run with no arguments
- **web**: diagnostic glyph icons next to editor lines
- **web**: hover shows diagnostic message plus reference doc
- **lsp**: go to definition for references
- **lsp**: outline model and view files as document symbols
- **lsp**: format documents via canonical model serialization
- **lsp**: hover shows diagnostic reference docs
- **web**: show compiler diagnostics as Code page squiggles
- **lsp**: add rhizome lsp stdio server with whole-line diagnostics
- **web**: rename definitions from the Inventory page
- lean component/instance op split, no redirects
- rename component definitions in place
- **web**: show diagnostic location before code in diagnostics list
- **web**: add cinematic viewer controls to the explore view
- **web**: open command palette with Ctrl/Cmd-K
- **web**: show palette shortcut hint in navbar
- **web**: toggle snap with S instead of holding Ctrl
- **web**: flash activity hint on zoom to fill
- **web**: show keyboard shortcuts on modeling toolbar
- **web**: fade ancestors of dragged components too
- **web**: fade dragged components half-transparent
- **web**: toggle cinematic mode from the command palette
- **web**: raise strong line contrast in all themes
- **web**: add cinematic isometric view to modeling canvas
- **web**: full-height cells for canvas toolbars
- **web**: cycle theme through light, dark and netrunner with toast
- **web**: use full-height cells in the diagnostics bar
- **web**: use full-height cells in the navbar
- **web**: use Lucide icons for Overview stats
- **logo**: publish the Rhizome brandbook on GitHub Pages
- **logo**: play the reveal intro large and centered, then dock it
- **logo**: add a social preview reveal animation script
- **web**: fade and scale a component's blue connect handles in and out with its selection
- **web**: give undo/redo its own, quicker transition time (250 ms) next to the view transition (500 ms)
- **web**: keep a selected component's colour and animate its selection frames in and out
- **web**: show connection names on diagrams in the case they have in the model
- **web**: make diagram transitions last 500 ms by default
- **web**: show the Netrunner theme's signage: grid crosshairs, a display-word landing title and checker markers
- **web**: add the opt-in Netrunner theme, acid lime and ultramarine on black, to the theme picker
- **logo**: render the social preview at double resolution
- **logo**: show the social preview's back screenshot in the dark theme
- **web**: set the component tree, pane headers and canvas toolbar in the sans font with compact tree rows
- **web**: restyle menus, the command palette, tree, panes, tour and cards to the 0.17.0 design
- **web**: set the navigation links in the sans font and mark the current page
- **web**: draw diagrams as hairline CAD parts with Lucide icons
- **web**: theme the code editor in near-monochrome HCL
- restrict component colors to seven model colors and icons to Lucide names
- **web**: restyle buttons, badges and form fields as square mono controls
- **web**: show toasts at the bottom right and keep warnings and errors until dismissed
- **web**: restyle the app on the 0.17.0 neutral light and dark themes in Inter and JetBrains Mono
- **logo**: set the Rhizome wordmark in Inter

### Fix

- **web**: stretch the Overview view gallery to fill its grid row
- **web**: draw the Code page's find widget icons correctly
- **lsp**: clear fixed diagnostics in unopened files and exit on shutdown
- **web**: colour completion bars by verdict and label them for screen readers
- **web**: use the app's icon set in the completion breakdown
- **web**: keep Code page glyphs and markers across content loads
- **core**: satisfy clippy for delete split
- **server**: update MCP tool list gates for definition rename
- **web**: move toast notifications to upper-right
- **web**: only announce explicit zoom-to-fill actions
- **web**: repair drag-translucency e2e and translucentNodes lint
- **web**: name the empty inventory filter result
- **web**: keep filter help tooltip inside the modeling sidebar
- **web**: remove snap-cell outlines in canvas toolbar
- **web**: keep navbar project title vertically centered
- **web**: navbar cells truly fill the bar, buttons keep old width
- **web**: show a plain rectangle as the active tab indicator
- **web**: give the Inventory tabs room above their selection underline
- **web**: make the view filter's help badge a keyboard-reachable button
- **web**: go back to the projects list from an open project through the Rhizome link
- **web**: show the package placeholder, not a leftover Font Awesome book, for Inventory components without an icon
- **web**: draw checkboxes with square corners, like every other control
- warn about an unknown component color instead of failing the model
- **web**: lay out diagram labels in their final font

### Refactor

- **lsp**: cache compiles and tidy the server
- **web**: show diagnostics with no line on the Code page like the editor does
- **cli**: drop legacy root-level views.hcl support
- **core**: point module paths at renamed rename modules
- **core**: rename mutation modules to match ops
- **web**: place toolbar kbd hints inline in extra-small size
- **web**: keep bordered kbd chips in toolbar corners
- **web**: make toolbar shortcut hints corner-style like Excalidraw
- **logo**: make the Remotion end frame the social preview
- **logo**: single-source brand SVGs and shots in logo/remotion/public
- **logo**: single-source the landing gradient in logo/remotion/public

## 0.16.0 (2026-11-29)

### Feat

- **logo**: set the Rhizome wordmark in Inter
- **core**: report the line of the view-file block each view diagnostic is about
- **web**: add "New child component" to the component right-click menu
- **web**: edit component, connection and protocol tags as chips
- **web**: rename a connection from the Connection Inspector
- **language**: add `full_name` and `description` to the `project` block
- **web**: jump from a diagnostic to its line in the Code page
- **core**: report the file and line of the block each diagnostic is about
- **web**: use matching underlined tabs in the inventory sidebars
- **web**: keep connections and view layout when renaming a port
- **web**: show the documentation button with the component's fields
- **web**: add a reset to default button for diagram transition time
- **web**: explain why a connected port cannot be hidden
- **web**: explain view filters in a tooltip next to Include tags
- **web**: ease diagram transitions in and out so they start and stop gently
- **web**: slide block labels smoothly when a diagram switch changes their alignment
- **modeling**: show unconnected ports in a view from the Components tree
- **web**: edit a view's filter tags as chips in the Modeling sidebar
- **core**: warn when a view misses components its include_tags filter requires
- **web**: always open on the landing page, with your projects one click away

### Fix

- **web**: draw & < > and quotes in annotation text as typed
- **server**: stop waiting on a stalled Sentry upload and log a warning
- **server**: answer 502 instead of crashing when the host has no CA certificates
- **web**: keep a renamed component's nodes in every view
- **web**: delete the connection the open view shows when another system uses its name
- **web**: show the selected connection in the inspector when another system uses its name
- **web**: fade connections in and out when switching diagrams in Explore and Inventory
- **web**: shorten the leaf checkbox label to "Atomic (no sub-components)"
- **web**: keep shown port labels on screen during view transitions
- **web**: switch diagrams in Explore on the first click
- **web**: stop a parent block from covering its children during diagram transitions
- **web**: stretch the expanded diagnostics panel across the full window width
- **book**: make `just bs` work in a clean environment

## 0.15.0 (2026-11-27)

### BREAKING CHANGE

- the CLI binary is now `rhizome` (was `rhizz`), the crates
are `rhizome-*`, and the `RHIZZ_*` environment variables (e.g. RHIZZ_ADDR,
RHIZZ_DATA_DIR) are now `RHIZOME_*`. The default data dir is `rhizome-data`.

### Feat

- **web**: round the corners of the browser tab icon
- **web**: show the browser tab icon as a dark logo on a white background
- **web**: show the Rhizome logo in tabs of browsers without SVG icon support
- **web**: show the Rhizome logo as the browser tab icon
- **web**: show project logo on landing page
- **logo**: poster stills for the videos, dark variants on GitHub's canvas
- **logo**: 5-second intro animation that settles into the lockup
- **logo**: dark-background variants, swapped in by the brandbook
- **logo**: render the animated-gradient mark as Full HD MP4
- **logo**: strip construction sheet down to the bare drawing
- **logo**: construction sheet with generator-derived helper lines
- **mcp**: add create_project tool
- **web**: show the logo mark in the navbar next to the Rhizz text
- **logo**: esoteric concept set (tree of life, Metatron graph, seed of life, mandala, kamea sigil, natal chart)
- **logo**: hairline concept set after the Thousand Plateaus covers
- **logo**: second-round concepts (refined plateau/mesh, R monogram, zz network, nested systems, rhizome stem)
- **logo**: fixed-tangent notch fillets and stronger dot-joint fillets
- **palette**: add open-settings and toggle-theme actions
- **web**: dock network status at bar far right, hide below sm
- **web**: ring spinner plus idle Project Saved pill
- **web**: network activity tracker and bottom-bar widget
- **web**: move theme toggle and tour entry into settings
- **web**: add global settings modal with theme, warning level and transition

### Fix

- **web**: align landing logo inline with the Rhizome wordmark
- **web**: apply navbar logo mask via quoted style directives
- **ci**: parse ImageMagick 7 AE output in assets-check
- **web**: clip modeling toolbar so it cannot overlap sidebars
- **web**: satisfy typescript-eslint 8.74 rules
- **deps**: bump minimatch via npm audit fix
- **web**: dismiss settings modal with Escape
- **web**: wrap settings help text instead of truncating
- **nix**: drop pinned coverage toolchain, Rust 1.99.1 with LLVM 23 tools

### Refactor

- rename the application from Rhizz to Rhizome
- share the empty-project seed between core, wasm and web
- **web**: unify zoom-to-fill margin at 0.9 via FIT_FRACTION
- **nix**: inline landing pipeline into task scripts, drop scripts/ dir
- **nix**: drop vestigial coverage and wasm tooling from default devshell
- **nix**: single-source task toolchains for scripts and devshell
- **nix**: point CI at runnable task scripts instead of the devshell
- **nix**: runnable task scripts instead of one big devshell

### Perf

- **vrt**: stop modal stories waiting out Storybook's animation cap

## 0.14.0 (2026-11-23)

### BREAKING CHANGE

- overwrite_model removed; use create_file with path system.hcl or main.hcl instead

### Feat

- **modeling**: draw delegation arrows by flow direction
- **modeling**: surround placed descendants when showing a parent
- **mcp**: migrate to modern-only 2026-07-28 stateless transport
- **mcp**: tighten input schemas to match runtime validation
- **mcp**: remove overwrite_model, keep create_file as single whole-file write
- **server**: shorten MCP versions to 16-char SHA-256 prefix
- **server**: add title and safety hints to MCP tools
- set external on delegation conversion in the same dialog
- convert typed delegation outer into proxy in one step

### Fix

- **deps**: bump rmcp to 3.11.0
- **deps**: bump url to 2.5.9 (RUSTSEC-2026-0592)
- **web**: stop seeding docs/.gitkeep in new projects
- **web**: surface server error body in VFS failure messages
- **server**: avoid string-slice clippy lints in short versions
- keep connection label weight stable when selected

### Refactor

- **nix**: runnable task scripts instead of one big devshell
- **core**: remove unused applied_none after AddConnection wipe
- **web,docs**: remove add_connection, keep connect_components
- **server**: remove add_connection tool, keep connect_components
- **core**: remove AddConnection op, keep connect_components
- **web**: seed stories from shared cross-level fixture

## 0.13.0 (2026-11-19)

### Feat

- require release headline in just bump
- **mcp**: info-level audit log for every tool call
- **mcp**: generic create_file + edit_file replacing create_doc/edit_documentation
- **proxy**: inspector badges, delegation dialog variant, MCP docs
- **proxy**: inspector badges, delegation dialog variant, omission-preserving updates
- **web**: proxy inspector badges, delegation dialog variant, omission-preserving updates
- **core**: track delegation terminal source; read model surfaces proxy/delegation
- **web**: delegation direct-or-omitted resolution and arrowless edges
- **core**: delegation scoring, round-trip, weather-service example
- **core**: delegation endpoints, proxy inference, E021/E022

### Fix

- **server**: serialize VFS file writes with MCP file tools
- **mcp**: silence clippy on audit log helper
- **mcp**: refuse empty edits, clarify view-on-broken-model refusal, file VFS-lock follow-up
- **web**: side-handle nested drop opens delegation dialog without pageerror

## 0.12.0 (2026-11-16)

### Feat

- remove connection start_side/end_side routing overrides
- **web**: endpoint icons in connection inspector, copy cleanup

### Fix

- **deps**: bump rustix to 1.1.6 for RUSTSEC-2026-0486

## 0.11.1 (2026-11-09)

### Fix

- **deps**: bump rmcp to 3.9 for RUSTSEC-2026-0462

## 0.11.0 (2026-11-09)

### Feat

- **web**: add unlock button to project lock menu
- **web**: show release tag in build footer
- **server**: expose build tag via /api/version
- **web**: explain Projected badge and disabled rows via title tooltips
- **web**: upload first change immediately, debounce the rest
- **web**: grey out unshowable connections with explanatory tooltip
- **web**: tween follower canvas into remote diagram changes
- **core**: reject slash in block labels with E004
- **web**: omit inward projected ancestor-descendant edges
- **web**: draggable projected port dots with persistence
- **web**: draw projected edges on canvas
- **web**: list all connections with Projected badge in sidebar
- **web**: add projection resolver for projected connections

### Fix

- **coverage**: pin coverage to Rust 1.98.1 until 1.99 profiles are fixed
- **deps**: bump wasm-bindgen to 0.2.130 to match nixpkgs
- **clippy**: satisfy assert_is_empty and double_must_use lints from nixpkgs bump
- **nix**: skip cargo-llvm-cov self-tests broken by nixpkgs bump
- **web**: fade ports with their edges during view transitions
- **web**: generate VFS ids without requiring a secure context

### Refactor

- **coverage**: provision pinned toolchain via coverage devshell
- **web**: drop obsolete lock VRT baselines
- **web**: remove lock badge from diagnostics status bar

## 0.10.0 (2026-11-06)

### Feat

- **web**: freeze Modeling inspectors and tree while locked by another user
- **web**: freeze Modeling canvas while locked by another user
- **web**: follower auto-reload on remote version change
- **web**: fold lock badge into project title trigger
- **server,web**: tune and harden project locks, mark 0004 implemented
- **server**: add voluntary lock release endpoint
- **mcp**: enforce AI project lock on writes, echo version and lock on reads
- **web**: follow project locks with read-only UI
- **server**: replace whole-VFS PUT with per-project writes
- **server**: add per-project lock manager and project state

### Fix

- **web**: log rejected project saves to Sentry
- **web**: scope server writes to changed projects with fresh versions
- anchor single-knee connection labels to the longer leg
- render connection labels as pills like port labels

## 0.9.0 (2026-11-01)

### Feat

- add grid and zoom-to-fill toolbar to explore and inventory diagrams
- **modeling**: allow selecting which ports to remove on delete
- **modeling**: hide port labels unused by drawn edges
- **mcp**: add overwrite_model whole-file repair tool
- **modeling**: restyle port labels as solid node-colored tags
- **modeling**: smart single- vs double-knee connection routing
- **web**: auto-capture landing backgrounds in VRT flow
- **modeling**: unify ports across read-only diagrams, labels only, no dots
- **modeling**: persist per-view port outline spots in view HCL
- **modeling**: prototype draggable port dots with labels and follow-the-dot edges

### Fix

- gate port dots on selection in modeling canvas
- rewrite connections on component instance rename
- revert bundled landing images to unblock VRT, keep port baselines
- run vrt-accept landing steps under nix for reproducibility
- unify port visibility to drawn connections only
- **core**: satisfy clippy for selective port removal
- **web**: drop port-less connection coverage, use port-path language
- **core**: require port paths in add_connection, clean endpoint language
- **mcp**: include overwrite_model in tools/list expectation
- **web**: use port paths in refused-delete e2e fixture
- **book**: name port paths in book examples
- **web**: use port paths in connection unit tests
- **server**: require port paths in connection tools
- **core**: require port path in every connection endpoint (E003)
- **examples**: name port paths in all connections
- **web**: refresh README/book landing shot from VRT baseline
- **web**: fill landing hero to viewport height in EmptyLanding shot
- **modeling**: keep port tooltip on one line for stable title text
- **modeling**: slide ports along the outline during tweens
- **modeling**: carry ports through view transition tweens

### Refactor

- reuse modeling toolbar with grid and zoom-to-fill on inventory and explore
- **modeling**: unify port types on DiagramStaticPort, drop dead code
- **web**: copy landing backgrounds in vrt-accept recipe
- **modeling**: require portsByIndex on all diagram views

## 0.8.0 (2026-10-28)

### Feat

- **mcp**: add create_doc tool for docs
- **mcp**: add edit_documentation tool for docs
- **mcp**: add connection, port and protocol mutation tools
- **mcp**: add model-mutation tools part 2
- **mcp**: add model-mutation tools part 1

## 0.7.0 (2026-10-25)

### BREAKING CHANGE

- a connection that sets encapsulates no longer compiles.
Remove E003 and E004 with their spec files; the codes are not reused.

### Feat

- **mcp**: add model-mutation tools part 1
- **server**: add MCP tools: `list_files`, `read_file`, `check_project`
- **modeling**: animate connection preview line
- **modeling**: say Keep and confirm connection removal with a toast
- **modeling**: delete connection popup with port cleanup
- **web**: render markdown in DaisyUI toast alerts
- **inventory**: edit protocol encapsulates as a searchable list
- **modeling**: show port connection status in connection inspector
- **web**: show port flags inline and name the connection in the dialog preview
- **web**: add New connection dialog that creates the ports with the connection
- **core**: add connect_components op that creates a connection with its ports
- **web**: link a connection's protocol to its Inventory entry
- **web**: replace the Interfaces placeholder with a Protocols tab
- **web**: project protocol messages and filter protocols for the inventory
- **web**: mirror protocol ops and read protocol usage
- **core**: add add_protocol, update_protocol and delete_protocol ops
- **web**: extract connection inspector with protocol, connection and realization panels (W.2)
- **web**: add protocol read helpers for the connection inspector (W.2)
- **core**: add update_connection op and connection read model (W.1)
- **core**: warn on incomplete connections (W019) and migrate examples
- **web**: animate book-example view transitions
- **core**: warn on realization hierarchy and protocol compatibility (W020, W021)
- **rhizz-server**: paginate MCP fetch_projects output
- **core**: resolve realized_by and detect cycles (0002.3)
- **core**: resolve protocol encapsulates and detect cycles (0002.2)
- **server**: add proof-of-concept MCP endpoint
- **core**: add protocol leaf/encapsulates and connection realized_by schema

### Fix

- **server**: require a model source for read_file and refuse non-regular or oversized files
- **web**: make inline code readable and keep toast dismiss button visible
- **server**: allow public hostname on MCP endpoint

### Refactor

- cargo update
- **modeling**: inline single-use port key helper
- **core**: reuse known scope label in port cleanup
- **core**: merge delete connection port branches
- **modeling**: trim delete-connection request and labels
- **web**: reuse action fields for connect op replay
- **web**: drop unreachable escape branch in dialog
- **core**: share label checks in connect op
- **core**: inline connect params into connect components
- **web**: delete unused LCA connection helper
- **core**: remove connection.encapsulates
- **web**: extract shared DiagramSceneView presenter for diagram transitions

## 0.6 (2026-10-19)

Baseline of Rhizz.
